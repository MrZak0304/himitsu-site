// きょうタブ。当日の記録(タグ・本文・画像・日課チェック)をロックなしで登録・編集(R1)。

import { tagSlotInfo, slotStatusText } from '../core/tag-slots.js';
import { acceptImages, normalizePushIndex, removeImageAt, MAX_IMAGES_PER_DAY } from '../core/image-rules.js';
import { frequentTagIds } from '../core/tag-stats.js';
import { UI_ICONS } from '../icons.js';
import { requestRewarded, preloadRewarded, isRewardedReady, isAdFree } from '../ads.js';
import { canGrant, markGranted, AD_FREE_USED_MESSAGE } from '../core/ad-free-grants.js';
import { canMakeCard, CARD_EMPTY_MESSAGE } from './card-dialog.js';
import { streak } from '../core/streaks.js';
import { habitNameShown } from '../core/habit-stats.js';
import { weekDays, shortDateLabel } from '../core/plans.js';
import { renderPlanList } from './plan-dialog.js';
import { tr, formatLongDate } from '../i18n/index.js';
import { renderTagPalette } from './tag-palette.js';
import { normalizeTodayOrder } from '../core/today-layout.js';


export function initToday(ctx) {
  const $ = (id) => document.getElementById(id);
  const els = {
    date: $('today-date'),
    frequentWrap: $('today-frequent-wrap'),
    frequent: $('today-frequent'),
    allTagsHint: $('today-alltags-hint'),
    tags: $('today-tags'),
    tagFolders: $('today-tag-folders'),
    slotNote: $('tag-slot-note'),
    tagInput: $('new-tag-input'),
    tagAdd: $('new-tag-add'),
    watchAd: $('watch-ad-btn'),
    text: $('today-text'),
    imageAdd: $('image-add-btn'),
    imageInput: $('image-input'),
    imageNote: $('image-note'),
    images: $('today-images'),
    habits: $('today-habits'),
    habitNote: $('today-habit-note'),
    habitEdit: $('today-habit-edit'),
    habitFold: $('today-habit-fold'),
    habitFoldIcons: $('today-habit-fold-icons'),
    habitFoldLabel: $('today-habit-fold-label'),
    habitCount: $('today-habit-count'),
    blocks: $('today-blocks'),
    tagEmoji: $('new-tag-emoji'),
    textEmoji: $('today-text-emoji'),
    cardBtn: $('today-card-btn'),
    cardNote: $('today-card-note'),
    cards: $('today-cards'),
    streak: $('today-streak'),
    plans: $('today-plans'),
    week: $('today-week'),
    weekLabel: $('today-week-label'),
    plansEmpty: $('today-plans-empty'),
    planAdd: $('today-plan-add'),
  };
  let urls = [];
  let renderSeq = 0; // 連続操作時に古い描画が新しい描画を上書きしないための世代トークン
  let selectedDate = null; // 「今週の予定」で選んでいる日(既定はきょう)
  const openFolders = new Set(); // 開いているタグのフォルダ(最初は閉じる。アプリを開いている間だけ覚える)
  let habitsOpen = false; // きょうの日課が 2 つ以上のとき、しまった枠を開いているか(最初は閉じる=2026-10-28 PD。アプリを開いている間だけ覚える)

  function note(el, message) {
    el.hidden = !message;
    el.textContent = message ?? '';
  }

  async function slotState() {
    const settings = await ctx.stores.settings.get();
    const count = await ctx.stores.tags.userTagCount();
    return tagSlotInfo(settings.tagSlots, ctx.variant, count, { adFree: isAdFree() });
  }

  async function refresh() {
    renderSeq += 1;
    const seq = renderSeq;
    const today = ctx.todayKey();
    const now = new Date();
    els.date.textContent = formatLongDate(now.getFullYear(), now.getMonth() + 1, now.getDate());

    const [entry, tags, folders, habits, checks, slots, settings] = await Promise.all([
      ctx.stores.entries.get(today),
      ctx.stores.tags.list({ includeHidden: false }), // 隠したタグは入力候補に出さない
      ctx.stores.tagFolders.list(),
      ctx.stores.habits.list(),
      ctx.stores.habitLogs.forDate(today),
      slotState(),
      ctx.stores.settings.get(),
    ]);
    if (seq !== renderSeq) return; // より新しい refresh が始まっていたら破棄
    applyOrder(settings.todayOrder);

    // タグスタンプ
    const on = new Set(entry?.tags ?? []);
    const byId = new Map(tags.map((t) => [t.id, t]));
    ctx.stampPress?.setEnabled(settings.display.stampFeel);
    const toggleTag = async (tagId) => {
      const cur = (await ctx.stores.entries.get(today))?.tags ?? [];
      const next = cur.includes(tagId) ? cur.filter((id) => id !== tagId) : [...cur, tagId];
      ctx.stampPress?.press({ tagId, wasOn: cur.includes(tagId), isOn: next.includes(tagId) }); // 振動はここで。動きは描き直しのあと
      await ctx.stores.entries.upsert(today, { tags: next });
      ctx.notifySaved?.();
      refresh();
    };
    const makeStamp = (tag) => {
      const b = document.createElement('button');
      b.className = `tag-stamp${on.has(tag.id) ? ' on' : ''}`;
      b.dataset.tagId = tag.id;
      b.textContent = tag.name;
      b.onclick = () => toggleTag(tag.id);
      return b;
    };
    // フォルダごとにまとめる(最初は閉じる)。未分類のタグは見出しなしで並べる(v1.06 PD FB)
    renderTagPalette({ foldersEl: els.tagFolders, looseEl: els.tags, tags, folders, makeStamp, isOn: (t) => on.has(t.id), openFolders });
    ctx.stampPress?.apply(els.tagFolders, els.tags); // いま押したタグに、押しつけとにじみを付ける
    // フォルダのタグは「きょうのできごと」の下に「すべてのタグ」として並べる(2026-10-27 手描きの並び案・PD 了承)
    els.allTagsHint.hidden = els.tagFolders.hidden;

    // よく使うタグ(直近30日の頻出。hidden除外・すぐ押せる)。候補一覧に載っているものだけ。
    const allEntries = await ctx.stores.entries.all();
    const hiddenIds = new Set(); // 候補一覧(tags)は既に hidden 除外済みなので byId に無いものを弾く
    const freqIds = frequentTagIds(allEntries, today, { days: 30, limit: 6, hiddenTagIds: hiddenIds })
      .filter((id) => byId.has(id));
    if (freqIds.length > 0) {
      els.frequentWrap.hidden = false;
      els.frequent.replaceChildren(...freqIds.map((id) => makeStamp(byId.get(id))));
      ctx.stampPress?.apply(els.frequent); // 同じタグが「よく使うタグ」にも出ているときは、そちらにも
    } else {
      els.frequentWrap.hidden = true;
      els.frequent.replaceChildren();
    }

    // タグ枠(無料版): 残数と導線を常時表示する(2026-08-11 PD FB)。
    // いっぱいの時だけ隠す旧挙動をやめ、残りがある時も「あと〇個」を見せる。
    note(els.slotNote, slotStatusText(slots, { adFree: isAdFree() }));
    if (slots.reason === null && slots.remaining !== 0) els.slotNote.classList.remove('slot-full');
    else els.slotNote.classList.toggle('slot-full', !slots.canAdd);
    // free では枠に余裕があっても「広告を見て+1」を出す(いっぱいになる前から導線が見える)
    els.watchAd.hidden = ctx.variant !== 'free';
    updateWatchAdState();
    els.tagAdd.disabled = !slots.canAdd;

    // 連続記録(v1.1): 今日を含む連続日数。0日なら出さない(今日が未記録でも昨日までの連続を維持)
    const diaryDates = new Set(Object.entries(allEntries).filter(([, e]) => (e?.tags?.length ?? 0) > 0 || (e?.text ?? '') !== '' || (e?.images?.length ?? 0) > 0).map(([d]) => d));
    const days = streak(diaryDates, today);
    els.streak.hidden = days === 0 || !settings.display.streakBadge; // 設定で非表示にできる(PD FB)
    els.streak.textContent = days > 0 ? tr('連続{0}日', days) : '';

    // 予定(v1.06): 今週(きょうから 7 日)を 1 行に並べ、タップした日の予定を下に出す(PD FB 2026-10-13)。過去の予定は出さない(ロックの趣旨)
    const plansByDate = await ctx.stores.plans.all();
    if (seq !== renderSeq) return;
    const week = weekDays(plansByDate, today);
    if (!week.some((d) => d.date === selectedDate)) selectedDate = today;
    const editPlan = async (date, plan) => {
      const r = await ctx.planDialog.open({ date, plan });
      if (r.saved || r.removed) {
        refresh();
        ctx.refreshCalendar?.();
      }
    };
    els.week.replaceChildren(
      ...week.map((d) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `week-day${d.date === selectedDate ? ' on' : ''}${d.today ? ' today' : ''}`;
        b.dataset.date = d.date;
        b.setAttribute('role', 'tab');
        b.setAttribute('aria-selected', d.date === selectedDate ? 'true' : 'false');
        b.setAttribute('aria-label', tr('{0} 予定{1}件', shortDateLabel(d.date, today), d.count));
        const dow = document.createElement('span');
        dow.className = 'wd-dow';
        dow.textContent = d.today ? tr('きょう') : d.dow;
        const day = document.createElement('span');
        day.className = 'wd-day';
        day.textContent = String(d.day);
        const em = document.createElement('span');
        em.className = 'wd-emoji';
        em.textContent = d.emojis.join('');
        b.append(dow, day, em);
        b.onclick = () => {
          selectedDate = d.date;
          refresh();
        };
        return b;
      }),
    );
    const dayPlans = plansByDate[selectedDate] ?? [];
    els.weekLabel.textContent = tr('{0}の予定', shortDateLabel(selectedDate, today));
    renderPlanList(els.plans, dayPlans, { onTap: (p) => editPlan(selectedDate, p) });
    els.plansEmpty.hidden = dayPlans.length > 0;

    // きょうの1枚カード(v1.1): タグか写真があるときだけ押せる。保存済みカード(v1.05)はボタンの下に並べる
    els.cardBtn.disabled = !canMakeCard(entry);
    ctx.cardList?.render(els.cards, today, entry, { onChange: refresh });

    // 本文
    if (document.activeElement !== els.text) els.text.value = entry?.text ?? '';

    // 画像
    const imageIds = entry?.images ?? [];
    const pushIdx = normalizePushIndex(imageIds, entry?.pushImageIndex ?? null);
    const newUrls = [];
    const cells = await Promise.all(
      imageIds.map(async (id, idx) => {
        const rec = await ctx.pipeline.store.get(id);
        const cell = document.createElement('div');
        cell.className = 'image-cell';
        if (rec?.thumbBlob) {
          const url = URL.createObjectURL(rec.thumbBlob);
          newUrls.push(url);
          const img = document.createElement('img');
          img.src = url;
          img.alt = '';
          img.title = tr('サムネイルの範囲を変える');
          img.className = 'thumb-edit';
          // 写真をタップするとサムネイル(切り抜き範囲)を決め直せる(PD FB 3)
          img.onclick = () => ctx.cardDialog?.openThumb(today, [id]);
          cell.append(img);
        }
        const push = document.createElement('button');
        push.className = `push-btn${idx === pushIdx ? ' on' : ''}`;
        push.title = tr('一押しにする');
        push.innerHTML = idx === pushIdx ? UI_ICONS.starFill : UI_ICONS.star;
        push.onclick = async () => {
          await ctx.stores.entries.upsert(today, { pushImageIndex: idx });
          ctx.notifySaved?.();
          refresh();
        };
        // 写真の削除は全画面ポップアップを出さず、セル内の2段階タップで確認する
        // (×→「削除」に変わる。塗りつぶしの確認は重いというPD FB 2026-08-10)
        const del = document.createElement('button');
        del.className = 'del-btn';
        del.title = tr('削除');
        del.innerHTML = UI_ICONS.close;
        let confirming = false;
        let confirmTimer = null;
        const resetDel = () => {
          confirming = false;
          clearTimeout(confirmTimer);
          del.classList.remove('confirm');
          del.title = tr('削除');
          del.innerHTML = UI_ICONS.close;
        };
        del.onclick = async () => {
          if (!confirming) {
            confirming = true;
            del.classList.add('confirm');
            del.title = tr('もう一度タップで削除');
            del.textContent = tr('削除');
            confirmTimer = setTimeout(resetDel, 3000); // 触らなければ元に戻る
            return;
          }
          resetDel();
          const cur = await ctx.stores.entries.get(today);
          const r = removeImageAt(cur.images, cur.pushImageIndex, idx);
          await ctx.stores.entries.upsert(today, { images: r.images, pushImageIndex: r.pushIndex });
          await ctx.pipeline.store.remove(id).catch(() => {});
          refresh();
        };
        cell.append(push, del);
        return cell;
      }),
    );
    if (seq !== renderSeq) {
      for (const u of newUrls) URL.revokeObjectURL(u);
      return;
    }
    for (const u of urls) URL.revokeObjectURL(u);
    urls = newUrls;
    els.images.replaceChildren(...cells);
    els.imageAdd.disabled = imageIds.length >= MAX_IMAGES_PER_DAY;
    if (imageIds.length >= MAX_IMAGES_PER_DAY) note(els.imageNote, tr('画像は1日10枚までです。'));
    else note(els.imageNote, null);

    // 日課チェック(見出しに達成数を出す)
    const showHabitCount = (done) => {
      els.habitCount.textContent = habits.length > 0 ? `${done}/${habits.length}` : '';
    };
    showHabitCount(habits.filter((h) => checks[h.id] === true).length);
    if (habits.length === 0) {
      els.habits.replaceChildren();
      els.habitNote.hidden = false;
      els.habitNote.style.color = 'var(--text-dim)';
      els.habitNote.textContent = tr('日課はまだありません。「日課」タブから登録しましょう。');
    } else {
      els.habitNote.hidden = true;
      els.habits.replaceChildren(
        ...habits.map((habit) => {
          const li = document.createElement('li');
          const cb = document.createElement('input');
          cb.type = 'checkbox';
          cb.checked = checks[habit.id] === true;
          cb.dataset.habitId = habit.id;
          cb.onchange = async () => {
            await ctx.stores.habitLogs.setChecked(today, habit.id, cb.checked);
            const after = await ctx.stores.habitLogs.forDate(today);
            showHabitCount(habits.filter((h) => after[h.id] === true).length);
            renderHabitFold(habits, after);
            if (cb.checked && habits.every((h) => after[h.id] === true)) ctx.reactAllDone?.();
            ctx.refreshHabits?.();
          };
          const icon = document.createElement('span');
          icon.className = 'habit-icon';
          ctx.renderHabitIcon(icon, habit.icon);
          const name = document.createElement('span');
          name.className = 'habit-name';
          name.textContent = habitNameShown(habit);
          li.append(cb, icon, name);
          return li;
        }),
      );
    }
    renderHabitFold(habits, checks);
    ctx.stampPress?.done();
  }

  // 「編集 ›」: 日課タブへ移って日課を編集する(PD 依頼 2026-10-18)
  els.habitEdit.onclick = () => ctx.selectTab?.('habits');

  // きょうの日課の開け閉め(2026-10-28 PD「日課タブに全て収容され、🔽を押すと日課が全て展開される形」)。
  // 1 つなら行をそのまま出す。2 つ以上なら、全部を 1 つの枠(アイコン・達成数・▾)にしまい、押すと全部の行が開く
  function renderHabitFold(habits, checks) {
    const many = habits.length >= 2;
    els.habitFold.hidden = !many;
    els.habits.hidden = many && !habitsOpen;
    els.habitFold.classList.toggle('open', many && habitsOpen);
    els.habitFold.setAttribute('aria-expanded', many && habitsOpen ? 'true' : 'false');
    if (!many) return;
    els.habitFoldLabel.textContent = habitsOpen ? tr('とじる') : tr('{0}つの日課', habits.length);
    els.habitFoldIcons.replaceChildren(
      ...habits.map((h) => {
        const icon = document.createElement('span');
        icon.className = `habit-icon${checks[h.id] === true ? ' done' : ''}`;
        ctx.renderHabitIcon(icon, h.icon);
        return icon;
      }),
    );
  }
  els.habitFold.onclick = () => {
    habitsOpen = !habitsOpen;
    refresh();
  };

  // 項目の並び(2026-10-28 PD「設定画面で各項目の順番をいじれるように」)。設定の todayOrder のとおりに箱を並べる
  function applyOrder(order) {
    const boxes = new Map([...els.blocks.querySelectorAll(':scope > .today-block')].map((el) => [el.dataset.block, el]));
    for (const id of normalizeTodayOrder(order)) {
      const el = boxes.get(id);
      if (el) els.blocks.append(el);
    }
  }

  // 「🎉▾」: 絵文字のポップアップから、タグの名前・できごとに絵文字を入れる(2026-10-27 PD 了承)
  ctx.emojiPicker.attach(els.tagEmoji, els.tagInput);
  ctx.emojiPicker.attach(els.textEmoji, els.text, { onInsert: () => els.text.onchange() });

  // タグ追加(その場)
  els.tagAdd.onclick = async () => {
    let name = els.tagInput.value.trim();
    if (!name) return;
    if (!name.startsWith('#')) name = `#${name}`;
    const slots = await slotState();
    if (!slots.canAdd) {
      note(els.slotNote, slots.reason);
      return;
    }
    try {
      const tag = await ctx.stores.tags.add(name);
      const today = ctx.todayKey();
      const cur = (await ctx.stores.entries.get(today))?.tags ?? [];
      await ctx.stores.entries.upsert(today, { tags: [...cur, tag.id] });
      els.tagInput.value = '';
      ctx.notifySaved?.();
      refresh();
    } catch (err) {
      note(els.slotNote, err.message);
    }
  };
  els.tagInput.onkeydown = (e) => {
    if (e.key === 'Enter') els.tagAdd.click();
  };

  // リワードボタンは「広告が用意できたときだけ」押せる(App Review 2.1(a)対応:
  // タップ→広告が出ない、を構造的になくす。導線は常時表示のまま=ボタンの有効/無効だけが変わる)。
  // ロードに失敗したら60秒おきに静かに再試行する(新規AdMobアプリの配信制限が解けたら自然に有効化)。
  let adRetryTimer = null;
  async function updateWatchAdState() {
    if (ctx.variant !== 'free') return;
    if (isAdFree()) {
      // 広告なしのお試し期間(v1.14): 「+1」ボタン。その日に使ったら押せず、案内を出す
      els.watchAd.textContent = tr('枠を+1する');
      const s = await ctx.stores.settings.get();
      const used = !canGrant(s.adFreeGrants.tag, ctx.todayKey());
      els.watchAd.disabled = used;
      if (used) note(els.slotNote, `${els.slotNote.textContent ? `${els.slotNote.textContent} ` : ''}${AD_FREE_USED_MESSAGE}`);
      return;
    }
    els.watchAd.disabled = !isRewardedReady();
    const ok = await preloadRewarded();
    els.watchAd.disabled = !ok;
    if (!ok && adRetryTimer === null) {
      adRetryTimer = setTimeout(() => {
        adRetryTimer = null;
        updateWatchAdState();
      }, 60000);
    }
  }

  // リワード(Webはダミー視聴)→枠+1(恒久)
  els.watchAd.onclick = async () => {
    if (isAdFree()) {
      // 広告なしのお試し期間(v1.14): 押すとすぐ枠+1(恒久)。1 日 1 回まで
      const s = await ctx.stores.settings.get();
      const today = ctx.todayKey();
      if (canGrant(s.adFreeGrants.tag, today)) {
        await ctx.stores.settings.merge({
          tagSlots: { ...s.tagSlots, earned: s.tagSlots.earned + 1 },
          adFreeGrants: markGranted(s.adFreeGrants, 'tag', today),
        });
      }
      await refresh();
      return;
    }
    const isNative = window.Capacitor?.isNativePlatform?.();
    ctx.showLoading(isNative ? tr('広告を読み込んでいます…') : tr('広告(ダミー)を視聴中…'));
    let failReason = null;
    try {
      const r = await requestRewarded();
      if (r.ok) {
        const s = await ctx.stores.settings.get();
        await ctx.stores.settings.merge({ tagSlots: { ...s.tagSlots, earned: s.tagSlots.earned + 1 } });
      } else {
        failReason = r.reason;
      }
    } finally {
      ctx.hideLoading();
      // refresh() が枠の状況メッセージ(枠がいっぱいです…)で slotNote を上書きするため、
      // 「最後まで視聴すると増えます」等の理由はrefreshの後に出す(2026-08-10 PD実機報告)
      await refresh();
      if (failReason) note(els.slotNote, failReason);
    }
  };

  els.text.onchange = async () => {
    await ctx.stores.entries.upsert(ctx.todayKey(), { text: els.text.value });
    ctx.notifySaved?.();
    refresh(); // 本文だけの日も連続記録に数える
  };

  // きょうの1枚カード(v1.1)
  // 予定の追加(v1.06): 今日以降の日付を選んで入れる(未来の予定はロックの外=きょう画面から入れられる。PD 決定 2026-10-12)
  els.planAdd.onclick = async () => {
    const today = ctx.todayKey();
    const date = selectedDate >= today ? selectedDate : today; // 週の帯で選んでいる日を既定に
    const r = await ctx.planDialog.open({ date, pickDate: true, minDate: today });
    if (r.saved) {
      selectedDate = r.date; // 入れた日を開く(週の外なら refresh がきょうに戻す)
      refresh();
      ctx.refreshCalendar?.();
    }
  };

  els.cardBtn.onclick = async () => {
    note(els.cardNote, null);
    const r = await ctx.cardDialog.open(ctx.todayKey());
    if (!r.opened) note(els.cardNote, r.reason ?? CARD_EMPTY_MESSAGE);
  };

  // 画像添付
  els.imageAdd.onclick = () => els.imageInput.click();
  els.imageInput.onchange = async () => {
    const files = [...els.imageInput.files];
    els.imageInput.value = '';
    if (files.length === 0) return;
    const today = ctx.todayKey();
    const current = (await ctx.stores.entries.get(today))?.images ?? [];
    const verdict = acceptImages(current.length, files.length);
    if (verdict.reason) note(els.imageNote, verdict.reason);
    if (verdict.accepted === 0) return;
    ctx.showLoading(tr('写真を保存中…'));
    const added = [];
    try {
      for (const file of files.slice(0, verdict.accepted)) {
        // IDB put の完了後に entry を更新する(逆順禁止)。失敗時は当該画像のみ通知。
        const { id } = await ctx.pipeline.saveImage(file, 'entry');
        const cur = await ctx.stores.entries.get(today);
        const images = [...(cur?.images ?? []), id];
        await ctx.stores.entries.upsert(today, {
          images,
          pushImageIndex: normalizePushIndex(images, cur?.pushImageIndex ?? null),
        });
        added.push(id);
      }
      ctx.notifySaved?.();
    } catch (err) {
      note(els.imageNote, err.message);
    } finally {
      ctx.hideLoading();
      await refresh();
    }
    // 追加した写真のサムネイル(切り抜き範囲)をその場で決める(PD FB 3)。既定のままだと映えない切り抜きになるため
    if (added.length > 0) await ctx.cardDialog?.openThumb(today, added);
  };

  return { refresh };
}
