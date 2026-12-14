// 設定タブ(R19)。タグ管理・リマインダー・ロック設定・キャラ選択・テーマ・バックアップ・有料版案内。

import { hashValue, hashAnswer, makeSalt } from '../core/lock.js';
import { availableThemes, canUseCustomTheme, CUSTOM_THEME_ID } from '../core/themes.js';
import { hexToHsv, hsvToHex } from '../core/color.js';
import { applyTheme, applyBackgroundImage } from './theme.js';
import { CHARACTERS, EXPRESSION_LABELS } from '../characters.js';
import { UI_ICONS } from '../icons.js';
import { buildLabel, whenAdsReady, privacyOptionsAvailable, openPrivacyOptions } from '../ads.js';
import { deliverBackup, BACKUP_EXT, BACKUP_PREFIX } from '../backup-io.js';
import { syncReminder } from '../notifications.js';
import { reviewAvailable, openStoreReview } from '../review.js';
import { feedbackUrl, appVersionLabel, FEEDBACK_ADDRESS } from '../feedback.js';
import { todayKey } from '../core/dates.js';
import { tagUsage } from '../core/tags-usage.js';
import { tagSlotInfo } from '../core/tag-slots.js';
import { TODAY_BLOCKS, normalizeTodayOrder, moveTodayBlock, moveTodayBlockTo, isDefaultTodayOrder } from '../core/today-layout.js';
import { STAMP_COLORS, STAMP_SHAPES, DEFAULT_BUILTIN_STAMP, clampAlpha, clampRotate, stampRotate, STAMP_ORIENTS, stampOrient } from '../core/stamp.js';
import { drawStampPreview, currentThemeColors, loadBitmap } from '../card-render.js';
import { tr, getLanguagePreference, privacyPolicyUrl } from '../i18n/index.js';
import { renderLanguageChoices, changeLanguage } from './language.js';

export function initSettings(ctx) {
  const $ = (id) => document.getElementById(id);
  const els = {
    tagList: $('tag-manage-list'),
    tagNote: $('tag-manage-note'),
    folderInput: $('new-folder-input'),
    folderAdd: $('new-folder-add'),
    folderNote: $('folder-manage-note'),
    tagInput: $('settings-new-tag-input'),
    tagAdd: $('settings-new-tag-add'),
    reminderEnabled: $('reminder-enabled'),
    reminderTime: $('reminder-time'),
    reminderNote: $('reminder-note'),
    monthlyEnabled: $('monthly-enabled'),
    planReminderTime: $('plan-reminder-time'),
    streakBadge: $('streak-badge-enabled'),
    stampFeel: $('stamp-feel-enabled'),
    todayOrderList: $('today-order-list'),
    todayOrderReset: $('today-order-reset'),
    langChoices: $('lang-choices'),
    monthlyNote: $('monthly-note'),
    lockEnabled: $('lock-enabled'),
    lockSetupBtn: $('lock-setup-btn'),
    lockSetup: $('lock-setup'),
    lockPass1: $('lock-pass1'),
    lockPass2: $('lock-pass2'),
    lockQuestion: $('lock-question'),
    lockAnswer: $('lock-answer'),
    lockSetupNote: $('lock-setup-note'),
    lockSaveBtn: $('lock-save-btn'),
    charGrid: $('character-grid'),
    charAddBtn: $('character-add-btn'),
    charImageInput: $('character-image-input'),
    exprImageInput: $('expression-image-input'),
    charNote: $('character-note'),
    themeGrid: $('theme-grid'),
    customEditor: $('custom-theme-editor'),
    customBg: $('custom-bg'),
    customAccent: $('custom-accent'),
    customBgSwatches: $('custom-bg-swatches'),
    customAccentSwatches: $('custom-accent-swatches'),
    customBgSpectrum: $('custom-bg-spectrum'),
    customAccentSpectrum: $('custom-accent-spectrum'),
    customSave: $('custom-theme-save'),
    customBgImageAdd: $('custom-bg-image-add'),
    customBgImageClear: $('custom-bg-image-clear'),
    customBgImageInput: $('custom-bg-image-input'),
    customOverlay: $('custom-overlay'),
    customPanelTransparency: $('custom-panel-transparency'),
    customBgNote: $('custom-bg-note'),
    themeNote: $('theme-note'),
    exportBtn: $('backup-export-btn'),
    importBtn: $('backup-import-btn'),
    importInput: $('backup-import-input'),
    backupNote: $('backup-note'),
    purchaseGroup: $('purchase-group'),
    aboutBuild: $('about-build'),
    privacyLink: $('privacy-link'),
    feedbackLink: $('feedback-link'),
    feedbackNote: $('feedback-note'),
    rateAppBtn: $('rate-app-btn'),
    rateAppNote: $('rate-app-note'),
    adPrivacyBtn: $('ad-privacy-btn'),
    adPrivacyNote: $('ad-privacy-note'),
  };
  let charUrls = [];

  function note(el, message, ok = false) {
    el.hidden = !message;
    el.textContent = message ?? '';
    el.style.color = ok ? 'var(--ok)' : '';
  }

  // --- タグ管理 ---
  // 使用中タグの整理ダイアログ(C案)。'hide' | 'jump' | 'delete' | null(やめる)を返す
  const tagActionPopup = document.getElementById('tag-action-popup');
  function askTagAction(message) {
    return new Promise((resolve) => {
      document.getElementById('tag-action-message').textContent = message;
      tagActionPopup.hidden = false;
      const done = (v) => {
        tagActionPopup.hidden = true;
        resolve(v);
      };
      document.getElementById('tag-action-hide').onclick = () => done('hide');
      document.getElementById('tag-action-jump').onclick = () => done('jump');
      document.getElementById('tag-action-delete').onclick = () => done('delete');
      document.getElementById('tag-action-cancel').onclick = () => done(null);
    });
  }

  // タグ削除フロー(C案): 未使用は即削除。使用中は 隠す/使用日へ移動/完全削除 を選ばせる。
  async function handleTagDelete(tag) {
    const entries = await ctx.stores.entries.all();
    const { dates, count } = tagUsage(entries, tag.id);
    if (count === 0) {
      if (!(await ctx.confirm(tr('「{0}」を削除しますか?', tag.name)))) return;
      await ctx.stores.tags.remove(tag.id, new Set());
      note(els.tagNote, null);
      refreshTags();
      ctx.refreshToday?.();
      return;
    }
    const choice = await askTagAction(
      tr('「{0}」は過去の記録の {1}日 で使われています。どうしますか?', tag.name, count),
    );
    if (choice === 'hide') {
      await ctx.stores.tags.setHidden(tag.id, true);
      note(els.tagNote, tr('「{0}」を一覧から隠しました(過去の記録は残っています)。', tag.name), true);
      refreshTags();
      ctx.refreshToday?.();
    } else if (choice === 'jump') {
      ctx.goToDate?.(dates[0]); // 最初の使用日へ(ふりかえり=ロックの内側)
    } else if (choice === 'delete') {
      if (
        !(await ctx.confirm(
          tr('本当に「{0}」を完全に削除しますか?過去の記録 {1}日 からもこのタグが外れます(元に戻せません)。', tag.name, count),
          { okLabel: tr('完全に削除'), cancelLabel: tr('やめる') },
        ))
      ) {
        return;
      }
      await ctx.stores.entries.removeTagEverywhere(tag.id);
      await ctx.stores.tags.forceRemove(tag.id);
      note(els.tagNote, tr('「{0}」を完全に削除しました。', tag.name), true);
      refreshTags();
      ctx.refreshToday?.();
    }
  }

  // --- フォルダ管理 ---
  // フォルダはタグの一覧の中で、まとまり(開閉できる見出し)として出す(v1.06 PD FB)。ここでは作るだけ
  async function refreshFolders() {
    await refreshTags();
  }

  els.folderAdd.onclick = async () => {
    const name = els.folderInput.value.trim();
    if (!name) {
      note(els.folderNote, tr('フォルダの名前を入力してください。'));
      els.folderInput.focus();
      return;
    }
    try {
      const folder = await ctx.stores.tagFolders.add(name);
      openFolderIds.add(folder.id); // 作ったフォルダは開いて見せる(中からタグを足せる)
      els.folderInput.value = '';
      note(els.folderNote, null);
      refreshTags();
      ctx.refreshToday?.();
    } catch (err) {
      note(els.folderNote, err.message);
    }
  };
  els.folderInput.onkeydown = (e) => {
    if (e.key === 'Enter') els.folderAdd.click();
  };

  // 設定からもタグを追加できる(2026-08-11 PD FB)。無料版は枠上限を尊重する。
  // folderId を渡すとそのフォルダに入れる(フォルダの中の入力欄。v1.06 PD FB)。追加できたら true
  async function addTag(input, folderId = null) {
    let name = input.value.trim();
    if (!name) return false;
    if (!name.startsWith('#')) name = `#${name}`;
    const settings = await ctx.stores.settings.get();
    const count = await ctx.stores.tags.userTagCount();
    const slots = tagSlotInfo(settings.tagSlots, ctx.variant, count);
    if (!slots.canAdd) {
      note(els.tagNote, slots.reason);
      return false;
    }
    try {
      const tag = await ctx.stores.tags.add(name);
      if (folderId) await ctx.stores.tags.setFolder(tag.id, folderId);
      input.value = '';
      note(els.tagNote, null);
      refreshTags();
      ctx.refreshToday?.();
      return true;
    } catch (err) {
      note(els.tagNote, err.message);
      return false;
    }
  }
  els.tagAdd.onclick = () => addTag(els.tagInput);
  els.tagInput.onkeydown = (e) => {
    if (e.key === 'Enter') els.tagAdd.click();
  };

  // --- タグのスタンプ設定ダイアログ(v1.05) ---
  const sd = {
    root: $('stamp-dialog'),
    title: $('stamp-title'),
    preview: $('stamp-preview'),
    colors: $('stamp-colors'),
    alpha: $('stamp-alpha'),
    alphaValue: $('stamp-alpha-value'),
    shapes: $('stamp-shapes'),
    rotate: $('stamp-rotate'),
    rotateValue: $('stamp-rotate-value'),
    mode: $('stamp-mode'),
    detail: $('stamp-detail'),
    orients: $('stamp-orients'),
    orientWrap: $('stamp-orient-wrap'),
    imagePick: $('stamp-image-pick'),
    imageClear: $('stamp-image-clear'),
    imageInput: $('stamp-image-input'),
    note: $('stamp-note'),
    save: $('stamp-save'),
    reset: $('stamp-reset'),
    cancel: $('stamp-cancel'),
  };
  // 編集中の下書き: { tag, draft(stamp|null=既定), pendingFile(選び直した画像), bitmap(プレビュー用) }
  let stampEdit = null;

  // 内蔵スタンプの下書き(色・形・向き・透過度を触ったとき)。画像から切り替えても回転は引き継ぐ
  function stampBuiltinDraft() {
    const d = stampEdit.draft;
    return d?.type === 'builtin' ? d : { ...DEFAULT_BUILTIN_STAMP, rotate: stampRotate(d) };
  }

  // 「オリジナル」を選んだときの下書き: 保存ずみのオリジナルがあればそれ、無ければ内蔵の初期値
  function stampOriginalDraft() {
    const saved = stampEdit.tag.stamp;
    return saved ? structuredClone(saved) : { ...DEFAULT_BUILTIN_STAMP };
  }

  function previewPanel() {
    return getComputedStyle(document.documentElement).getPropertyValue('--panel').trim() || '#ffffff';
  }

  async function renderStampDialog() {
    const { tag, draft } = stampEdit;
    sd.title.textContent = tr('タグのスタンプ: {0}', tag.name);
    const builtin = draft?.type === 'builtin' ? draft : null;
    // デフォルト(null)/オリジナル(内蔵か画像)の切り替え。デフォルトのときは細かい設定を出さない(2026-10-12 PD FB)
    for (const b of sd.mode.querySelectorAll('[data-mode]')) b.classList.toggle('on', (b.dataset.mode === 'original') === !!draft);
    sd.detail.hidden = !draft;
    sd.colors.replaceChildren(
      ...STAMP_COLORS.map((c) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `swatch ${c.id === 'theme' ? 'theme' : c.id === 'transparent' ? 'transparent' : ''}${builtin?.color === c.id ? ' is-selected' : ''}`;
        if (c.hex) b.style.background = c.hex;
        b.dataset.color = c.id;
        b.title = c.name;
        b.setAttribute('aria-label', c.name);
        b.onclick = () => {
          stampEdit.draft = { ...stampBuiltinDraft(), color: c.id };
          stampEdit.pendingFile = null;
          stampEdit.bitmap = null;
          renderStampDialog();
        };
        return b;
      }),
    );
    sd.alpha.disabled = !builtin;
    sd.alpha.value = String(Math.round((builtin?.alpha ?? 1) * 100));
    sd.alphaValue.textContent = `${sd.alpha.value}%`;
    sd.rotate.value = String(stampRotate(draft));
    sd.rotateValue.textContent = `${stampRotate(draft)}°`;
    sd.shapes.replaceChildren(
      ...STAMP_SHAPES.map((sh) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `mini-btn${builtin?.shape === sh.id ? ' on' : ''}`;
        b.dataset.shape = sh.id;
        b.textContent = sh.name;
        b.onclick = () => {
          stampEdit.draft = { ...stampBuiltinDraft(), shape: sh.id };
          stampEdit.pendingFile = null;
          stampEdit.bitmap = null;
          renderStampDialog();
        };
        return b;
      }),
    );
    sd.orients.replaceChildren(
      ...STAMP_ORIENTS.map((o) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `mini-btn${stampOrient(builtin) === o.id && builtin ? ' on' : ''}`;
        b.dataset.orient = o.id;
        b.textContent = o.name;
        b.onclick = () => {
          stampEdit.draft = { ...stampBuiltinDraft(), orient: o.id };
          stampEdit.pendingFile = null;
          stampEdit.bitmap = null;
          renderStampDialog();
        };
        return b;
      }),
    );
    const isImage = draft?.type === 'image';
    sd.orientWrap.hidden = isImage; // 画像スタンプに文字の向きは無い
    sd.imageClear.hidden = !isImage;
    sd.imagePick.textContent = isImage ? tr('別の画像にする') : tr('画像をえらぶ');
    // プレビュー(画像は選んだファイル or 保存済みの画像)
    if (isImage && !stampEdit.bitmap) {
      if (stampEdit.pendingFile) stampEdit.bitmap = await loadBitmap(stampEdit.pendingFile).catch(() => null);
      else {
        const rec = await ctx.pipeline.store.get(draft.imageId).catch(() => null);
        if (rec?.blob) stampEdit.bitmap = await loadBitmap(rec.blob).catch(() => null);
      }
    }
    if (!stampEdit) return; // 待っている間に閉じられた
    drawStampPreview(sd.preview, { text: tag.name, stamp: draft, theme: currentThemeColors(), bitmap: stampEdit.bitmap, panel: previewPanel() });
  }

  function openStampDialog(tag) {
    stampEdit = { tag, draft: tag.stamp ? structuredClone(tag.stamp) : null, pendingFile: null, bitmap: null };
    note(sd.note, null);
    sd.root.hidden = false;
    renderStampDialog();
  }

  function closeStampDialog() {
    stampEdit = null;
    sd.root.hidden = true;
    sd.imageInput.value = '';
  }

  sd.mode.onclick = (e) => {
    const b = e.target.closest('[data-mode]');
    if (!b || !stampEdit) return;
    stampEdit.draft = b.dataset.mode === 'original' ? stampOriginalDraft() : null;
    stampEdit.pendingFile = null;
    stampEdit.bitmap = null;
    renderStampDialog();
  };
  sd.alpha.oninput = () => {
    if (!stampEdit) return;
    stampEdit.draft = { ...stampBuiltinDraft(), alpha: clampAlpha(Number(sd.alpha.value) / 100) };
    sd.alphaValue.textContent = `${sd.alpha.value}%`;
    drawStampPreview(sd.preview, { text: stampEdit.tag.name, stamp: stampEdit.draft, theme: currentThemeColors(), bitmap: null, panel: previewPanel() });
  };
  // 回転(2026-10-12 PD FB): 内蔵・画像のどちらにも効く。既定(null)から回すと内蔵スタンプの下書きになる
  sd.rotate.oninput = () => {
    if (!stampEdit) return;
    const rotate = clampRotate(Number(sd.rotate.value));
    const d = stampEdit.draft;
    stampEdit.draft = d?.type === 'image' ? { ...d, rotate } : { ...stampBuiltinDraft(), rotate };
    sd.rotateValue.textContent = `${rotate}°`;
    drawStampPreview(sd.preview, { text: stampEdit.tag.name, stamp: stampEdit.draft, theme: currentThemeColors(), bitmap: stampEdit.bitmap, panel: previewPanel() });
  };
  sd.imagePick.onclick = () => sd.imageInput.click();
  sd.imageInput.onchange = () => {
    const file = sd.imageInput.files[0];
    sd.imageInput.value = '';
    if (!file || !stampEdit) return;
    stampEdit.draft = { type: 'image', imageId: stampEdit.draft?.type === 'image' ? stampEdit.draft.imageId : '', rotate: stampRotate(stampEdit.draft) };
    stampEdit.pendingFile = file;
    stampEdit.bitmap = null;
    renderStampDialog();
  };
  sd.imageClear.onclick = () => {
    if (!stampEdit) return;
    stampEdit.draft = { ...DEFAULT_BUILTIN_STAMP, rotate: stampRotate(stampEdit.draft) };
    stampEdit.pendingFile = null;
    stampEdit.bitmap = null;
    renderStampDialog();
  };
  sd.cancel.onclick = closeStampDialog;

  // 保存: 画像を選んでいれば画像ストアへ(kind:'stamp')。前の画像スタンプは参照が外れたら消す
  async function saveStamp(nextDraft) {
    const { tag } = stampEdit;
    const prevImageId = tag.stamp?.type === 'image' ? tag.stamp.imageId : null;
    let stamp = nextDraft;
    ctx.showLoading(tr('スタンプを保存中…'));
    try {
      if (stamp?.type === 'image' && stampEdit.pendingFile) {
        const { id } = await ctx.pipeline.saveImage(stampEdit.pendingFile, 'stamp');
        stamp = { type: 'image', imageId: id, rotate: stampRotate(stamp) };
      }
      if (stamp?.type === 'image' && !stamp.imageId) stamp = null;
      await ctx.stores.tags.setStamp(tag.id, stamp);
      if (prevImageId && stamp?.imageId !== prevImageId) await ctx.pipeline.store.remove(prevImageId).catch(() => {});
    } catch (err) {
      note(sd.note, err.message ?? tr('スタンプを保存できませんでした。'));
      return false;
    } finally {
      ctx.hideLoading();
    }
    return true;
  }
  sd.save.onclick = async () => {
    if (!stampEdit) return;
    if (await saveStamp(stampEdit.draft)) {
      closeStampDialog();
      note(els.tagNote, null);
      refreshTags();
    }
  };
  // 編集をリセット(2026-10-12 PD FB 2 回目): 下書きを「最後に保存した状態」に戻すだけ。保存も閉じもしない。
  // デフォルトに戻したいときは「デフォルト」を選んで保存する。取り消すのは「やめる」
  sd.reset.onclick = () => {
    if (!stampEdit) return;
    stampEdit.draft = stampEdit.tag.stamp ? structuredClone(stampEdit.tag.stamp) : null;
    stampEdit.pendingFile = null;
    stampEdit.bitmap = null;
    note(sd.note, null);
    renderStampDialog();
  };

  // 展開中のタグ(1つだけ)。再描画(改名・並べ替え後)でも開いたままにする
  let openTagId = null;
  // 開いているフォルダ(v1.06 PD FB)。フォルダは最初は閉じ、未分類は開いておく
  const openFolderIds = new Set();
  let unfiledOpen = true;

  async function refreshTags() {
    const [tags, folders] = await Promise.all([ctx.stores.tags.list(), ctx.stores.tagFolders.list()]);
    const known = new Set(folders.map((f) => f.id));
    const groupOf = (t) => (t.folderId && known.has(t.folderId) ? t.folderId : null); // 消えたフォルダの参照は未分類
    const allIds = tags.map((t) => t.id);
    // siblings = 同じフォルダ(または未分類)のタグ。上下の並べ替えはこの中で行う
    const makeTagItem = (tag, siblings) => {
      const i = siblings.indexOf(tag);
      // 1行=タグ名の見出し(タップで開閉)+操作メニュー(開いたときだけ表示)。
      // 2026-10-09 PD 報告「タグ名が潰れて読めない」→ ボタンを横に並べず、名前を全幅で出す
      const li = document.createElement('li');
      li.className = `tag-item${tag.hidden ? ' hidden-tag' : ''}${openTagId === tag.id ? ' open' : ''}`;
      const head = document.createElement('div');
      head.className = 'tag-head';
      head.setAttribute('role', 'button');
      head.setAttribute('aria-expanded', String(openTagId === tag.id));
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = tag.name;
      head.append(name);
      if (tag.hidden) {
        const badge = document.createElement('span');
        badge.className = 'badge';
        badge.textContent = tr('非表示');
        head.append(badge);
      }
      if (tag.builtin) {
        const badge = document.createElement('span');
        badge.className = 'badge';
        badge.textContent = tr('定番');
        head.append(badge);
      }
      if (tag.stamp) {
        const badge = document.createElement('span');
        badge.className = 'badge stamp';
        badge.textContent = tr('スタンプ');
        head.append(badge);
      }
      const chev = document.createElement('span');
      chev.className = 'chev';
      chev.innerHTML = UI_ICONS.down;
      head.append(chev);
      head.onclick = (e) => {
        if (e.target.closest('input')) return; // 改名の入力中は開閉しない
        openTagId = openTagId === tag.id ? null : tag.id;
        refreshTags();
      };
      const actions = document.createElement('div');
      actions.className = 'tag-actions';
      actions.hidden = openTagId !== tag.id;
      li.append(head, actions);
      // 隠したタグは「表示に戻す」ボタンを出す
      if (tag.hidden) {
        const show = document.createElement('button');
        show.className = 'mini-btn';
        show.textContent = tr('表示に戻す');
        show.onclick = async () => {
          await ctx.stores.tags.setHidden(tag.id, false);
          note(els.tagNote, null);
          refreshTags();
          ctx.refreshToday?.();
        };
        actions.append(show);
      }
      const rename = document.createElement('button');
      rename.className = 'mini-btn';
      rename.textContent = tr('改名');
      rename.onclick = () => {
        const input = document.createElement('input');
        input.type = 'text';
        input.value = tag.name;
        input.maxLength = 30;
        const save = async () => {
          let v = input.value.trim();
          if (v) {
            if (!v.startsWith('#')) v = `#${v}`;
            try {
              await ctx.stores.tags.rename(tag.id, v);
              note(els.tagNote, null);
            } catch (err) {
              note(els.tagNote, err.message);
            }
          }
          refreshTags();
          ctx.refreshToday?.();
        };
        input.onkeydown = (e) => {
          if (e.key === 'Enter') input.blur();
        };
        input.onblur = save;
        name.replaceWith(input);
        input.focus();
      };
      // 並べ替えは上下ボタン(ドラッグ化はPD確認後の磨き込み候補)
      const up = document.createElement('button');
      up.className = 'mini-btn';
      up.innerHTML = UI_ICONS.up;
      // 同じまとまりの隣のタグと入れ替える(全体の並びの中で位置を交換)
      const swapWith = async (other) => {
        const ids = [...allIds];
        const a = ids.indexOf(tag.id);
        const b = ids.indexOf(other.id);
        [ids[a], ids[b]] = [ids[b], ids[a]];
        await ctx.stores.tags.reorder(ids);
      };
      up.disabled = i === 0;
      up.onclick = async () => {
        await swapWith(siblings[i - 1]);
        refreshTags();
        ctx.refreshToday?.();
      };
      const down = document.createElement('button');
      down.className = 'mini-btn';
      down.innerHTML = UI_ICONS.down;
      down.disabled = i === siblings.length - 1;
      down.onclick = async () => {
        await swapWith(siblings[i + 1]);
        refreshTags();
        ctx.refreshToday?.();
      };
      const del = document.createElement('button');
      del.className = 'mini-btn danger';
      del.textContent = tr('削除');
      del.onclick = async () => {
        try {
          await handleTagDelete(tag); // C案: 未使用は即削除、使用中は 隠す/使用日/完全削除
        } catch (err) {
          note(els.tagNote, err.message);
        }
      };
      // フォルダ割り当て(D&Dの代わりにプルダウン。Execution note のフォールバック)
      const folderSel = document.createElement('select');
      folderSel.className = 'folder-select';
      const none = document.createElement('option');
      none.value = '';
      none.textContent = tr('未分類');
      folderSel.append(none);
      for (const f of folders) {
        const opt = document.createElement('option');
        opt.value = f.id;
        opt.textContent = f.name;
        if (tag.folderId === f.id) opt.selected = true;
        folderSel.append(opt);
      }
      folderSel.onchange = async () => {
        const to = folderSel.value || null;
        await ctx.stores.tags.setFolder(tag.id, to);
        // 移した先のまとまりを開いて、タグを見失わないようにする
        if (to) openFolderIds.add(to);
        else unfiledOpen = true;
        refreshTags();
        ctx.refreshToday?.();
      };
      // タグのスタンプ設定(v1.05・PD 要望 2026-10-09)。反映先はカードだけ
      const stampBtn = document.createElement('button');
      stampBtn.className = 'mini-btn stamp-btn';
      stampBtn.textContent = tr('スタンプ');
      stampBtn.onclick = () => openStampDialog(tag);
      actions.append(rename, folderSel, stampBtn, up, down, del);
      return li;
    };

    // フォルダが無いときは、今までどおりタグを並べるだけ
    if (folders.length === 0) {
      els.tagList.replaceChildren(...tags.map((tag) => makeTagItem(tag, tags)));
      return;
    }
    // フォルダごとのまとまり(見出しをタップで開閉)+最後に「未分類」(v1.06 PD FB)
    const makeGroup = (folder) => {
      const members = tags.filter((t) => groupOf(t) === (folder?.id ?? null));
      const open = folder ? openFolderIds.has(folder.id) : unfiledOpen;
      const li = document.createElement('li');
      li.className = `folder-group${open ? ' open' : ''}`;
      if (folder) li.dataset.folderId = folder.id;
      else li.dataset.unfiled = '1';
      const head = document.createElement('div');
      head.className = 'folder-head';
      head.setAttribute('role', 'button');
      head.setAttribute('aria-expanded', String(open));
      const chev = document.createElement('span');
      chev.className = 'chev';
      chev.innerHTML = UI_ICONS.down;
      const name = document.createElement('span');
      name.className = 'folder-name';
      name.textContent = folder ? folder.name : tr('未分類');
      const count = document.createElement('span');
      count.className = 'folder-count';
      count.textContent = String(members.length);
      head.append(chev, name, count);
      head.onclick = (e) => {
        if (e.target.closest('button')) return;
        if (folder) {
          if (open) openFolderIds.delete(folder.id);
          else openFolderIds.add(folder.id);
        } else {
          unfiledOpen = !open;
        }
        refreshTags();
      };
      if (folder) {
        // フォルダを消してもタグは消えない(未分類へ戻す)
        const del = document.createElement('button');
        del.className = 'mini-btn danger';
        del.textContent = tr('削除');
        del.onclick = async () => {
          if (!(await ctx.confirm(tr('フォルダ「{0}」を削除しますか?中のタグは消えずに未分類に戻ります。', folder.name)))) return;
          await ctx.stores.tagFolders.remove(folder.id);
          await ctx.stores.tags.clearFolder(folder.id);
          openFolderIds.delete(folder.id);
          note(els.folderNote, null);
          refreshTags();
          ctx.refreshToday?.();
        };
        head.append(del);
      }
      const body = document.createElement('div');
      body.className = 'folder-body';
      body.hidden = !open;
      const list = document.createElement('ul');
      list.className = 'manage-list';
      list.append(...members.map((tag) => makeTagItem(tag, members)));
      if (members.length === 0) {
        const empty = document.createElement('p');
        empty.className = 'note-inline';
        empty.textContent = folder ? tr('このフォルダにはまだタグがありません。') : tr('フォルダに入っていないタグはありません。');
        body.append(empty);
      }
      body.append(list);
      if (folder) {
        // このフォルダにタグを追加(PD「試したい」2026-10-14)
        const row = document.createElement('div');
        row.className = 'tag-add-row';
        const input = document.createElement('input');
        input.type = 'text';
        input.maxLength = 30;
        input.placeholder = tr('このフォルダにタグを追加');
        const add = document.createElement('button');
        add.className = 'btn sub';
        add.textContent = tr('追加');
        add.onclick = () => addTag(input, folder.id);
        input.onkeydown = (e) => {
          if (e.key === 'Enter') add.click();
        };
        row.append(input, add);
        body.append(row);
      }
      li.append(head, body);
      return li;
    };
    els.tagList.replaceChildren(...folders.map(makeGroup), makeGroup(null));
  }

  // --- リマインダー(保存+ネイティブでは実通知のスケジュール同期) ---
  async function saveReminder() {
    const next = await ctx.stores.settings.merge({
      reminder: { enabled: els.reminderEnabled.checked, time: els.reminderTime.value || '21:00' },
    });
    const r = await syncReminder(next.reminder);
    note(els.reminderNote, r.ok ? null : r.reason);
  }
  els.reminderEnabled.onchange = saveReminder;
  els.reminderTime.onchange = saveReminder;
  // 表示(v1.1): 連続バッジのON/OFF
  // merge は項目ごとの置き換えなので、display はいまの値に重ねて保存する(片方を変えて、もう片方を既定に戻さない)
  els.streakBadge.onchange = async () => {
    const cur = await ctx.stores.settings.get();
    await ctx.stores.settings.merge({ display: { ...cur.display, streakBadge: els.streakBadge.checked } });
    ctx.refreshToday?.();
  };
  // 表示: スタンプを押す手ごたえ(動きと振動)のON/OFF
  els.stampFeel.onchange = async () => {
    const cur = await ctx.stores.settings.get();
    const s = await ctx.stores.settings.merge({ display: { ...cur.display, stampFeel: els.stampFeel.checked } });
    ctx.stampPress?.setEnabled(s.display.stampFeel);
  };
  // きょう画面の並び(2026-10-28 PD)。「↑」「↓」で入れ替え、すぐきょう画面に反映する
  const TODAY_BLOCK_LABELS = {
    habits: tr('きょうの日課'),
    plans: tr('今週の予定'),
    frequent: tr('よく使うタグ'),
    tags: tr('タグ(#あたらしいタグ)'),
    text: tr('きょうのできごと'),
    folders: tr('すべてのタグ(フォルダ)'),
    photos: tr('写真'),
    card: tr('きょうの1枚カード'),
  };
  async function saveTodayOrder(order) {
    await ctx.stores.settings.merge({ todayOrder: order });
    renderTodayOrder(order);
    ctx.refreshToday?.();
  }
  function renderTodayOrder(raw) {
    const order = normalizeTodayOrder(raw);
    els.todayOrderList.replaceChildren(
      ...order.map((id, i) => {
        const li = document.createElement('li');
        li.dataset.block = id;
        // 行のどこかを長押しすると持ち上がり、上下に動かすと並べ替わる(2026-10-28 PD「長押しで持ち上げて」。B 案=↑↓も残す)。
        // 長押しの前に指が動いたらふつうのスクロール。「≡」は目印で、押さえるとすぐ持ち上がる
        const handle = document.createElement('span');
        handle.className = 'today-order-handle';
        handle.textContent = '≡';
        handle.setAttribute('aria-hidden', 'true');
        handle.onpointerdown = (e) => {
          if (e.button !== undefined && e.button !== 0) return;
          e.preventDefault();
          e.stopPropagation();
          startOrderDrag(e, li, id, order);
        };
        li.onpointerdown = (e) => waitLongPress(e, li, id, order);
        const label = document.createElement('span');
        label.className = 'today-order-name';
        label.textContent = TODAY_BLOCK_LABELS[id] ?? id;
        const up = document.createElement('button');
        up.type = 'button';
        up.className = 'mini-btn';
        up.dataset.dir = 'up';
        up.innerHTML = UI_ICONS.up;
        up.title = tr('上へ');
        up.setAttribute('aria-label', tr('上へ'));
        up.disabled = i === 0;
        up.onclick = () => saveTodayOrder(moveTodayBlock(order, id, -1));
        const down = document.createElement('button');
        down.type = 'button';
        down.className = 'mini-btn';
        down.dataset.dir = 'down';
        down.innerHTML = UI_ICONS.down;
        down.title = tr('下へ');
        down.setAttribute('aria-label', tr('下へ'));
        down.disabled = i === order.length - 1;
        down.onclick = () => saveTodayOrder(moveTodayBlock(order, id, 1));
        li.append(handle, label, up, down);
        return li;
      }),
    );
    els.todayOrderReset.disabled = isDefaultTodayOrder(order);
  }
  els.todayOrderReset.onclick = () => saveTodayOrder([...TODAY_BLOCKS]);

  // 長押し(0.4 秒)で持ち上げる。それまでに 8px より動いたり離したりしたらやめる(スクロールや「↑」「↓」のため)
  const LONG_PRESS_MS = 400;
  function waitLongPress(e, li, id, order) {
    if ((e.button !== undefined && e.button !== 0) || e.target.closest('button')) return;
    const x0 = e.clientX;
    const y0 = e.clientY;
    let last = e;
    const timer = setTimeout(() => {
      stop();
      startOrderDrag(last, li, id, order);
    }, LONG_PRESS_MS);
    const move = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      last = ev;
      if (Math.hypot(ev.clientX - x0, ev.clientY - y0) > 8) stop();
    };
    const stop = () => {
      clearTimeout(timer);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
  }

  // 持ち上げている間は画面をスクロールさせない(2026-10-28 PD「編集中はスクロールをロック」)。
  // iOS は touchstart の時点で登録済みの、passive でない touchmove でしか止められないので、リストに常に置いておく
  let orderDragging = false;
  els.todayOrderList.addEventListener('touchmove', (e) => { if (orderDragging) e.preventDefault(); }, { passive: false });
  els.todayOrderList.addEventListener('contextmenu', (e) => e.preventDefault()); // 長押しのメニューを出さない

  // 持ち上げた行は指の下にとどめる。指の今の位置と各行の位置を毎回比べるので、途中でスクロールが入ってもずれない。
  // 行はリストの外へは出さず、となりの行の真ん中を越えたら入れ替える。離した位置で保存する
  function startOrderDrag(e, li, id, order) {
    const list = els.todayOrderList;
    try {
      li.setPointerCapture?.(e.pointerId);
    } catch {
      // すでに離した指など、捕まえられないときはそのまま
    }
    const grab = e.clientY - li.getBoundingClientRect().top; // 行の上端から指までの距離
    orderDragging = true;
    li.classList.add('dragging');
    navigator.vibrate?.(10);
    const place = (clientY) => {
      li.style.translate = '';
      for (;;) {
        const r = li.getBoundingClientRect();
        const box = list.getBoundingClientRect();
        const mid = clientY - grab + r.height / 2; // 入れ替えは指の位置で決める(リストの端より外へ動かしても端の行と入れ替わる)
        const prev = li.previousElementSibling;
        const next = li.nextElementSibling;
        if (next && mid > next.getBoundingClientRect().top + next.offsetHeight / 2) {
          list.insertBefore(next, li);
        } else if (prev && mid < prev.getBoundingClientRect().top + prev.offsetHeight / 2) {
          list.insertBefore(li, prev);
        } else {
          const top = Math.min(Math.max(clientY - grab, box.top), box.bottom - r.height); // 見た目はリストの中にとどめる
          li.style.translate = `0 ${top - r.top}px`;
          return;
        }
      }
    };
    const move = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      ev.preventDefault();
      place(ev.clientY);
    };
    const end = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      orderDragging = false;
      li.classList.remove('dragging');
      li.style.translate = '';
      const to = [...list.children].indexOf(li);
      const next = moveTodayBlockTo(order, id, to);
      if (next.join() !== normalizeTodayOrder(order).join()) saveTodayOrder(next);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  }

  // 言語(v1.06)。端末の言語に合わせる(既定)/ 日本語 / English。表示の言語が変わるときは読み込み直す(定数の文言も作り直すため)
  const renderLang = () =>
    renderLanguageChoices(els.langChoices, {
      ids: ['auto', 'ja', 'en', 'ko', 'zh-Hans', 'es', 'pt-BR'],
      current: getLanguagePreference(),
      onPick: async (id) => {
        if (id === getLanguagePreference()) return;
        if (!(await changeLanguage(ctx, id, { returnTo: 'settings-lang' }))) renderLang(); // 表示の言語が同じなら選択だけ変える
      },
    });
  renderLang();
  // 月のまとめ通知(v1.1)。文面の生成と実スケジュールは app.js 側(ctx.syncMonthly)
  els.monthlyEnabled.onchange = async () => {
    await ctx.stores.settings.merge({ monthlySummary: { enabled: els.monthlyEnabled.checked } });
    const r = (await ctx.syncMonthly?.({ requestPermission: true })) ?? { ok: true };
    note(els.monthlyNote, r.ok ? null : r.reason);
  };
  // 予定のお知らせの時刻(v1.16): 新しくお知らせをオンにするときの初期値。付いている予定の時刻は変えない
  els.planReminderTime.onchange = async () => {
    const next = await ctx.stores.settings.merge({ planReminder: { time: els.planReminderTime.value } });
    els.planReminderTime.value = next.planReminder.time; // 空・不正は既定(8:00)に戻る
  };
  // ネイティブでは通知が実際に届くため、Web向けの注記は隠す
  if (window.Capacitor?.isNativePlatform?.()) {
    document.getElementById('reminder-web-note')?.setAttribute('hidden', '');
  }

  // --- ロック設定 ---
  async function refreshLock() {
    const s = await ctx.stores.settings.get();
    els.lockEnabled.checked = s.lock.enabled;
    els.lockSetupBtn.hidden = !s.lock.enabled || !s.lock.passcodeHash;
    els.lockSetupBtn.textContent = tr('パスコードと合言葉を変更');
    if (!s.lock.enabled) els.lockSetup.hidden = true;
  }

  els.lockEnabled.onchange = async () => {
    const s = await ctx.stores.settings.get();
    if (els.lockEnabled.checked) {
      if (!s.lock.passcodeHash) {
        // 初回はパスコード設定が必要(保存時に有効化)。refreshLock で閉じないよう早期return
        els.lockEnabled.checked = false;
        els.lockSetup.hidden = false;
        return;
      }
      await ctx.stores.settings.merge({ lock: { ...s.lock, enabled: true } });
    } else {
      const okGo = await ctx.lock.requestUnlock();
      if (!okGo) {
        els.lockEnabled.checked = true;
        return;
      }
      await ctx.stores.settings.merge({ lock: { ...s.lock, enabled: false } });
    }
    ctx.syncMonthly?.().catch(() => {}); // ロック状態に合わせて通知文面を作り直す(権限は求めない)
    refreshLock();
  };

  // パスコード変更(2026-08-09 PD FB): 現在のパスコードで解除してから新しい値を設定する
  els.lockSetupBtn.onclick = async () => {
    if (!(await ctx.lock.requestUnlock())) return;
    els.lockSetup.hidden = false;
  };

  els.lockSaveBtn.onclick = async () => {
    const p1 = els.lockPass1.value;
    const p2 = els.lockPass2.value;
    const q = els.lockQuestion.value.trim();
    const a = els.lockAnswer.value.trim();
    if (p1.length < 4 || p1 !== p2) {
      note(els.lockSetupNote, tr('パスコードは4文字以上で、2回同じものを入力してください。'));
      return;
    }
    if (!q || !a) {
      note(els.lockSetupNote, tr('秘密の合言葉の質問と答えを入力してください(パスコードを忘れたときの再設定に使います)。'));
      return;
    }
    const salt = makeSalt();
    const answerSalt = makeSalt();
    await ctx.stores.settings.merge({
      lock: {
        enabled: true,
        prompted: true,
        passcodeHash: await hashValue(p1, salt),
        salt,
        secretQuestion: q,
        secretAnswerHash: await hashAnswer(a, answerSalt),
        answerSalt,
      },
    });
    els.lockPass1.value = '';
    els.lockPass2.value = '';
    els.lockAnswer.value = '';
    els.lockSetup.hidden = true;
    note(els.lockSetupNote, null);
    ctx.syncMonthly?.().catch(() => {}); // ロック状態に合わせて通知文面を作り直す(権限は求めない)
    refreshLock();
  };

  // --- キャラクター(初期5種+ユーザー保存キャラの一覧) ---
  async function refreshCharacters() {
    const s = await ctx.stores.settings.get();
    for (const u of charUrls) URL.revokeObjectURL(u);
    charUrls = [];
    const items = [];

    for (const [id, c] of Object.entries(CHARACTERS)) {
      const b = document.createElement('button');
      const on = s.character.type === 'builtin' && s.character.value === id;
      b.className = `choice-item${on ? ' on' : ''}`;
      b.innerHTML = `<span class="char-thumb">${c.svg()}</span><span>${c.name}</span>`;
      b.onclick = async () => {
        await ctx.stores.settings.merge({ character: { ...s.character, type: 'builtin', value: id } });
        refreshCharacters();
        ctx.renderCharacter?.();
      };
      items.push(b);
    }

    for (const char of s.customCharacters) {
      const rec = await ctx.pipeline.store.get(char.id);
      const item = document.createElement('div');
      item.className = 'char-item';
      const b = document.createElement('button');
      const on = s.character.type === 'custom' && s.character.value === char.id;
      b.className = `choice-item${on ? ' on' : ''}`;
      const thumb = document.createElement('span');
      thumb.className = 'char-thumb';
      if (rec?.thumbBlob) {
        const url = URL.createObjectURL(rec.thumbBlob);
        charUrls.push(url);
        thumb.innerHTML = `<img src="${url}" alt="">`;
      }
      const label = document.createElement('span');
      label.textContent = tr('マイキャラ');
      b.append(thumb, label);
      b.onclick = async () => {
        await ctx.stores.settings.merge({ character: { ...s.character, type: 'custom', value: char.id } });
        refreshCharacters();
        ctx.renderCharacter?.();
      };

      // 表情差分スロット(喜怒哀楽。登録は任意。ふだんはニュートラル=基準画像)
      const exprRow = document.createElement('div');
      exprRow.className = 'expr-row';
      for (const [key, exprLabel] of Object.entries(EXPRESSION_LABELS)) {
        const slot = document.createElement('button');
        slot.className = `expr-slot${char.expressions[key] ? ' set' : ''}`;
        slot.dataset.expr = key;
        slot.dataset.charId = char.id;
        slot.title = tr('表情「{0}」の画像を登録', exprLabel);
        if (char.expressions[key]) {
          const exprRec = await ctx.pipeline.store.get(char.expressions[key]);
          if (exprRec?.thumbBlob) {
            const url = URL.createObjectURL(exprRec.thumbBlob);
            charUrls.push(url);
            slot.innerHTML = `<img src="${url}" alt="${exprLabel}">`;
          } else {
            slot.textContent = exprLabel;
          }
        } else {
          slot.textContent = exprLabel;
        }
        slot.onclick = () => {
          pendingExpr = { charId: char.id, key };
          els.exprImageInput.click();
        };
        exprRow.append(slot);
      }

      const delBtn = document.createElement('button');
      delBtn.className = 'mini-btn danger';
      delBtn.textContent = tr('削除');
      delBtn.onclick = async () => {
        if (!(await ctx.confirm(tr('このキャラクターを削除しますか?(表情差分も削除されます)')))) return;
        const cur = await ctx.stores.settings.get();
        const target = cur.customCharacters.find((c) => c.id === char.id);
        const rest = cur.customCharacters.filter((c) => c.id !== char.id);
        const character =
          cur.character.type === 'custom' && cur.character.value === char.id
            ? { ...cur.character, type: 'builtin', value: 'cat' }
            : cur.character;
        await ctx.stores.settings.merge({ customCharacters: rest, character });
        for (const imgId of [char.id, ...Object.values(target?.expressions ?? {})]) {
          await ctx.pipeline.store.remove(imgId).catch(() => {});
        }
        refreshCharacters();
        ctx.renderCharacter?.();
      };

      item.append(b, exprRow, delBtn);
      items.push(item);
    }
    els.charGrid.replaceChildren(...items);

    for (const radio of document.querySelectorAll('input[name="char-pos"]')) {
      radio.checked = radio.value === s.character.position;
      radio.onchange = async () => {
        const cur = await ctx.stores.settings.get();
        await ctx.stores.settings.merge({ character: { ...cur.character, position: radio.value } });
        ctx.renderCharacter?.();
      };
    }

    // キャラクターの表示ON/OFF(2026-08-14 PD FB)
    const enabledBox = document.getElementById('character-enabled');
    enabledBox.checked = s.character.enabled !== false;
    enabledBox.onchange = async () => {
      const cur = await ctx.stores.settings.get();
      await ctx.stores.settings.merge({ character: { ...cur.character, enabled: enabledBox.checked } });
      ctx.renderCharacter?.();
    };
  }

  let pendingExpr = null;
  els.exprImageInput.onchange = async () => {
    const file = els.exprImageInput.files[0];
    els.exprImageInput.value = '';
    if (!file || !pendingExpr) return;
    const { charId, key } = pendingExpr;
    pendingExpr = null;
    ctx.showLoading(tr('画像を保存中…'));
    try {
      const { id } = await ctx.pipeline.saveImage(file, 'character');
      const cur = await ctx.stores.settings.get();
      const old = cur.customCharacters.find((c) => c.id === charId)?.expressions?.[key];
      const list = cur.customCharacters.map((c) =>
        c.id === charId ? { ...c, expressions: { ...c.expressions, [key]: id } } : c,
      );
      await ctx.stores.settings.merge({ customCharacters: list });
      if (old) await ctx.pipeline.store.remove(old).catch(() => {});
      note(els.charNote, null);
      refreshCharacters();
    } catch (err) {
      note(els.charNote, err.message);
    } finally {
      ctx.hideLoading();
    }
  };

  // セリフの編集(1行1セリフ。空にすると normalize が既定セリフへ戻す)
  const LINE_FIELDS = { joy: 'line-joy', anger: 'line-anger', sorrow: 'line-sorrow', fun: 'line-fun', allDone: 'line-alldone', saved: 'line-saved' };
  async function refreshLines() {
    const s = await ctx.stores.settings.get();
    for (const [key, id] of Object.entries(LINE_FIELDS)) {
      const el = $(id);
      if (document.activeElement !== el) el.value = s.characterLines[key].join('\n');
    }
  }
  for (const id of Object.values(LINE_FIELDS)) {
    $(id).onchange = async () => {
      const characterLines = {};
      for (const [key, fieldId] of Object.entries(LINE_FIELDS)) {
        characterLines[key] = $(fieldId).value.split('\n').map((t) => t.trim()).filter(Boolean);
      }
      await ctx.stores.settings.merge({ characterLines });
      refreshLines();
    };
  }

  els.charAddBtn.onclick = () => els.charImageInput.click();
  els.charImageInput.onchange = async () => {
    const file = els.charImageInput.files[0];
    els.charImageInput.value = '';
    if (!file) return;
    ctx.showLoading(tr('画像を保存中…'));
    try {
      const { id } = await ctx.pipeline.saveImage(file, 'character');
      const s = await ctx.stores.settings.get();
      await ctx.stores.settings.merge({
        customCharacters: [...s.customCharacters, { id, expressions: {} }],
        character: { ...s.character, type: 'custom', value: id },
      });
      note(els.charNote, null);
      refreshCharacters();
      ctx.renderCharacter?.();
    } catch (err) {
      note(els.charNote, err.message);
    } finally {
      ctx.hideLoading();
    }
  };

  // --- テーマ ---
  async function refreshThemes() {
    const s = await ctx.stores.settings.get();
    lastSettings = s; // スペクトラムのプレビューの土台
    const items = availableThemes(ctx.variant).map((t) => {
      const b = document.createElement('button');
      b.className = `choice-item${s.theme === t.id ? ' on' : ''}`;
      b.dataset.themeChoice = t.id;
      const sw = document.createElement('span');
      sw.className = 'theme-swatch';
      sw.dataset.theme = t.id; // [data-theme] の変数セットをスウォッチにも適用
      sw.innerHTML = '<span class="sw-bg" style="background:var(--bg)"></span><span class="sw-accent" style="background:var(--accent)"></span>';
      const label = document.createElement('span');
      label.textContent = t.name;
      b.append(sw, label);
      b.onclick = async () => {
        const next = await ctx.stores.settings.merge({ theme: t.id });
        applyTheme(next, ctx.variant);
        refreshThemes();
      };
      return b;
    });
    els.themeGrid.replaceChildren(...items);
    els.customEditor.hidden = !canUseCustomTheme(ctx.variant);
    if (ctx.variant === 'free') {
      note(els.themeNote, tr('有料版ではさらに15種のテーマとカスタムテーマが使えます。'), true);
    }
    if (s.customTheme) {
      els.customBg.value = s.customTheme.bg;
      els.customAccent.value = s.customTheme.accent;
      markSelectedSwatch(els.customBgSwatches, s.customTheme.bg);
      markSelectedSwatch(els.customAccentSwatches, s.customTheme.accent);
      bgSpectrum.setColor(s.customTheme.bg);
      accentSpectrum.setColor(s.customTheme.accent);
      els.customOverlay.value = String(Math.round((s.customTheme.overlay ?? 0.45) * 100));
      // 透け具合スライダー: 値=(1-不透明度)*100。大きいほど背景がよく透ける
      els.customPanelTransparency.value = String(Math.round((1 - (s.customTheme.panelAlpha ?? 0.88)) * 100));
      els.customBgImageClear.hidden = !s.customTheme.bgImage;
    } else {
      els.customBgImageClear.hidden = true;
    }
  }

  // カスタムテーマの色見本。ネイティブのカラーピッカーは黒スタートで「どんな色にできるか
  // ぱっと分からない」(2026-08-22 PD FB)。タップで即プレビュー+保存できる定番色を並べ、
  // 細かい調整は「ほかの色」のピッカーに残す。
  const BG_SWATCHES = [
    '#ffffff', '#f7f6f2', '#eef1f6', '#fdeef0', '#eaf5ee', '#fbf4e0',
    '#22243a', '#1a1c2e', '#2b2620', '#14201a', '#2a1f33', '#3a2323',
  ];
  const ACCENT_SWATCHES = [
    '#e2503b', '#f5842a', '#f5a623', '#7bb241', '#2fa36b', '#12a3a3',
    '#3a8ddb', '#3f6fd6', '#6a5acd', '#9c4dcc', '#e05a8a', '#8a6d3b',
  ];

  function renderSwatches(container, colors, kind) {
    const btns = colors.map((hex) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'swatch';
      b.style.background = hex;
      b.dataset.color = hex.toLowerCase();
      b.title = hex;
      b.setAttribute('aria-label', tr('{0} {1}', kind === 'bg' ? tr('背景色') : tr('アクセント色'), hex));
      b.onclick = async () => {
        try {
          if (kind === 'bg') { els.customBg.value = hex; await saveCustomTheme({ bg: hex }); }
          else { els.customAccent.value = hex; await saveCustomTheme({ accent: hex }); }
        } catch (err) { note(els.themeNote, err.message); }
      };
      return b;
    });
    container.replaceChildren(...btns);
  }

  // 現在の色と一致する見本に選択マークを付ける(いまどの色かひと目で分かるように)
  function markSelectedSwatch(container, value) {
    const v = String(value || '').toLowerCase();
    for (const b of container.children) {
      const on = b.dataset.color === v;
      b.classList.toggle('is-selected', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
  }

  renderSwatches(els.customBgSwatches, BG_SWATCHES, 'bg');
  renderSwatches(els.customAccentSwatches, ACCENT_SWATCHES, 'accent');

  // 自前スペクトラムカラーピッカー(2026-08-22 PD FB)。OS標準の <input type=color> は
  // iOS=スペクトラム / Android=HSVスライダー と機種で見た目が違い統一できない。自前描画すれば
  // 両OSで同じスペクトラム(彩度×明度の面+色相スライダー)にできる。ドラッグ中はプレビューのみ、
  // 指を離したら保存(透け具合スライダーの oninput/onchange と同じ流儀=ドラッグ中の連続書込を避ける)。
  let lastSettings = null; // プレビューの土台(refreshThemes が更新)

  function previewColor(patch) {
    const base = lastSettings?.customTheme ?? { bg: '#22243a', accent: '#f5a623', overlay: 0.45, panelAlpha: 0.88, bgImage: null };
    applyTheme({ ...(lastSettings ?? {}), theme: CUSTOM_THEME_ID, customTheme: { ...base, ...patch } }, ctx.variant);
  }

  function createSpectrum(container, { onPreview, onCommit }) {
    const sv = document.createElement('div');
    sv.className = 'spectrum-sv';
    const thumb = document.createElement('div');
    thumb.className = 'spectrum-thumb';
    sv.append(thumb);
    const hue = document.createElement('input');
    hue.type = 'range'; hue.min = '0'; hue.max = '360'; hue.step = '1';
    hue.className = 'spectrum-hue';
    hue.setAttribute('aria-label', tr('色あい'));
    container.replaceChildren(sv, hue);

    let h = 0, s = 1, v = 1;

    function paint() {
      sv.style.background =
        'linear-gradient(to top, #000, rgba(0,0,0,0)),' +
        'linear-gradient(to right, #fff, rgba(255,255,255,0)),' +
        `hsl(${h}, 100%, 50%)`;
      thumb.style.left = (s * 100) + '%';
      thumb.style.top = ((1 - v) * 100) + '%';
      thumb.style.background = hsvToHex(h, s, v);
      hue.value = String(Math.round(h));
    }

    function svFromPoint(clientX, clientY) {
      const r = sv.getBoundingClientRect();
      s = Math.max(0, Math.min(1, (clientX - r.left) / r.width));
      v = 1 - Math.max(0, Math.min(1, (clientY - r.top) / r.height));
      paint();
      onPreview(hsvToHex(h, s, v));
    }

    let dragging = false;
    sv.addEventListener('pointerdown', (e) => {
      dragging = true;
      try { sv.setPointerCapture(e.pointerId); } catch { /* noop */ }
      svFromPoint(e.clientX, e.clientY);
      e.preventDefault();
    });
    sv.addEventListener('pointermove', (e) => {
      if (dragging) { svFromPoint(e.clientX, e.clientY); e.preventDefault(); }
    });
    const stop = (e) => {
      if (!dragging) return;
      dragging = false;
      try { sv.releasePointerCapture(e.pointerId); } catch { /* noop */ }
      onCommit(hsvToHex(h, s, v));
    };
    sv.addEventListener('pointerup', stop);
    sv.addEventListener('pointercancel', stop);

    // 色相スライダー: 動かしている間はプレビュー、離したら保存
    hue.addEventListener('input', () => { h = Number(hue.value); paint(); onPreview(hsvToHex(h, s, v)); });
    hue.addEventListener('change', () => { h = Number(hue.value); paint(); onCommit(hsvToHex(h, s, v)); });

    paint();
    // 外部(スウォッチ・保存済み値)から色を反映。onPreview/onCommit は呼ばない(ループ防止)
    return { setColor(hex) { const c = hexToHsv(hex); h = c.h; s = c.s; v = c.v; paint(); } };
  }

  const bgSpectrum = createSpectrum(els.customBgSpectrum, {
    onPreview: (hex) => previewColor({ bg: hex }),
    onCommit: async (hex) => {
      els.customBg.value = hex;
      try { await saveCustomTheme({ bg: hex }); } catch (err) { note(els.themeNote, err.message); }
    },
  });
  const accentSpectrum = createSpectrum(els.customAccentSpectrum, {
    onPreview: (hex) => previewColor({ accent: hex }),
    onCommit: async (hex) => {
      els.customAccent.value = hex;
      try { await saveCustomTheme({ accent: hex }); } catch (err) { note(els.themeNote, err.message); }
    },
  });

  // 現在のカスタム設定に部分パッチを当てて保存・適用(bg/accent が無ければ既定値で補う)
  async function saveCustomTheme(patch) {
    const cur = (await ctx.stores.settings.get()).customTheme;
    const base = cur ?? { bg: els.customBg.value, accent: els.customAccent.value, bgImage: null, overlay: 0.45, panelAlpha: 0.88 };
    const next = await ctx.stores.settings.merge({
      theme: CUSTOM_THEME_ID,
      customTheme: { ...base, ...patch },
    });
    applyTheme(next, ctx.variant);
    await applyBackgroundImage(next, ctx.variant, ctx.pipeline.store);
    refreshThemes();
    return next;
  }

  // 色を選んだら即座に画面へ反映(ライブプレビュー。2026-08-13 PD FB)。
  // 保存も同時に行うので「決定」を押さなくても選んだ色で使える。
  els.customBg.onchange = async () => {
    try {
      await saveCustomTheme({ bg: els.customBg.value });
    } catch (err) {
      note(els.themeNote, err.message);
    }
  };
  els.customAccent.onchange = async () => {
    try {
      await saveCustomTheme({ accent: els.customAccent.value });
    } catch (err) {
      note(els.themeNote, err.message);
    }
  };
  els.customSave.onclick = async () => {
    try {
      await saveCustomTheme({ bg: els.customBg.value, accent: els.customAccent.value });
      note(els.themeNote, tr('このテーマに決定しました。'), true);
    } catch (err) {
      note(els.themeNote, err.message);
    }
  };

  // 背景画像(有料版): リサイズ保存(不変条件5)→ customTheme.bgImage に画像IDを保持
  els.customBgImageAdd.onclick = () => els.customBgImageInput.click();
  els.customBgImageInput.onchange = async () => {
    const file = els.customBgImageInput.files[0];
    els.customBgImageInput.value = '';
    if (!file) return;
    ctx.showLoading(tr('背景画像を保存中…'));
    try {
      const { id } = await ctx.pipeline.saveImage(file, 'background');
      const prev = (await ctx.stores.settings.get()).customTheme?.bgImage;
      await saveCustomTheme({ bgImage: id });
      if (prev && prev !== id) await ctx.pipeline.store.remove(prev).catch(() => {}); // 旧背景を掃除
      note(els.customBgNote, tr('背景画像を設定しました。'), true);
    } catch (err) {
      note(els.customBgNote, err.message);
    } finally {
      ctx.hideLoading();
    }
  };
  els.customBgImageClear.onclick = async () => {
    const prev = (await ctx.stores.settings.get()).customTheme?.bgImage;
    await saveCustomTheme({ bgImage: null });
    if (prev) await ctx.pipeline.store.remove(prev).catch(() => {});
    note(els.customBgNote, tr('背景画像を外しました。'), true);
  };
  // スライダーはドラッグ中(oninput)に CSS変数だけを更新して滑らかにプレビューし、
  // 離した時(onchange)に保存する。プレビューは画像を読み直さないので軽い。
  els.customPanelTransparency.oninput = () => {
    document.documentElement.style.setProperty('--panel-alpha', String(1 - Number(els.customPanelTransparency.value) / 100));
  };
  els.customPanelTransparency.onchange = async () => {
    // スライダー値=透け具合(%)。不透明度 = 1 - 値/100
    await saveCustomTheme({ panelAlpha: 1 - Number(els.customPanelTransparency.value) / 100 });
  };
  els.customOverlay.oninput = () => {
    document.documentElement.style.setProperty('--bg-overlay', String(Number(els.customOverlay.value) / 100));
  };
  els.customOverlay.onchange = async () => {
    await saveCustomTheme({ overlay: Number(els.customOverlay.value) / 100 });
  };

  // --- バックアップ(書き出し・取り込みともロック解除の内側: R13) ---
  els.exportBtn.onclick = async () => {
    if (!(await ctx.lock.requestUnlock())) return;
    ctx.showLoading(tr('バックアップを作成中…'));
    try {
      const [entries, tags, folders, habits, habitLogs, settings, plans, imageRecords] = await Promise.all([
        ctx.stores.entries.all(),
        ctx.stores.tags.list(),
        ctx.stores.tagFolders.list(),
        ctx.stores.habits.list(),
        ctx.stores.habitLogs.all(),
        ctx.stores.settings.get(),
        ctx.stores.plans.all(),
        ctx.pipeline.store.list(),
      ]);
      const json = await ctx.backupIO.exportBackup({ entries, tags, folders, habits, habitLogs, settings, plans }, imageRecords);
      const r = await deliverBackup(json, `${BACKUP_PREFIX}${todayKey().replaceAll('-', '')}${BACKUP_EXT}`);
      // 保存せずに共有シートを閉じたときに「書き出しました」と言わない(2026-08-11 PD FB)
      if (r?.saved) note(els.backupNote, tr('書き出しました。ファイルは大切に保管してください。'), true);
      else note(els.backupNote, tr('書き出しをやめました(保存されていません)。'));
    } catch (err) {
      note(els.backupNote, err.message);
    } finally {
      ctx.hideLoading();
    }
  };

  els.importBtn.onclick = async () => {
    if (!(await ctx.lock.requestUnlock())) return;
    els.importInput.click();
  };

  els.importInput.onchange = async () => {
    const file = els.importInput.files[0];
    els.importInput.value = '';
    if (!file) return;
    if (!(await ctx.confirm(tr('取り込むと、今の記録・タグ・日課・予定・設定はすべて置き換えられます。よろしいですか?')))) return;
    ctx.showLoading(tr('バックアップを取り込み中…'));
    try {
      const text = await file.text();
      // 検証(スキーマ含む)はWorker内の parseBackup で行い、失敗時は既存データに触れない
      const { parsed, imageRecords } = await ctx.backupIO.importBackup(text);
      await ctx.pipeline.store.clear();
      for (const rec of imageRecords) await ctx.pipeline.store.put(rec);
      await ctx.stores.entries.replaceAll(parsed.entries);
      await ctx.stores.tags.replaceAll(parsed.tags);
      await ctx.stores.tagFolders.replaceAll(parsed.folders ?? []);
      await ctx.stores.habits.replaceAll(parsed.habits);
      await ctx.stores.habitLogs.replaceAll(parsed.habitLogs);
      await ctx.stores.settings.replaceAll(parsed.settings);
      await ctx.stores.plans.replaceAll(parsed.plans ?? {}); // v4。旧形式は空
      const s = await ctx.stores.settings.get();
      applyTheme(s, ctx.variant);
      await applyBackgroundImage(s, ctx.variant, ctx.pipeline.store);
      note(els.backupNote, tr('取り込みが完了しました。'), true);
      ctx.syncMonthly?.().catch(() => {}); // ロック状態に合わせて通知文面を作り直す(権限は求めない)
      ctx.syncPlanReminders?.(); // 取り込んだ予定のお知らせで予約し直す(v1.16)
      ctx.refreshAll?.();
    } catch (err) {
      note(els.backupNote, err.message);
    } finally {
      ctx.hideLoading();
    }
  };

  // --- 有料版案内・このアプリについて ---
  els.purchaseGroup.hidden = ctx.variant !== 'free';
  els.aboutBuild.textContent = tr('ビルド: {0}', buildLabel());
  els.privacyLink.href = privacyPolicyUrl(); // 表示の言語のページ(英語は en/、韓国語は ko/、中国語は zh-Hans/、スペイン語は es/、ポルトガル語は pt-BR/)
  // ご意見・ご要望を送る(v1.18): メールアプリを開くだけ。アプリからは何も送信しない。
  // 版はネイティブでだけ取れるので、取れたらリンクに足す(取れなくてもリンクは使える)
  els.feedbackLink.href = feedbackUrl();
  appVersionLabel().then((v) => {
    if (v) els.feedbackLink.href = feedbackUrl(v);
  });
  els.feedbackLink.onclick = () => {
    // メールアプリが無い端末では何も起きないので、押したあとに宛先を見せる(リンクの動きは止めない)
    els.feedbackNote.textContent = tr('メールアプリが開かないときは、{0} へお送りください。', FEEDBACK_ADDRESS);
    els.feedbackNote.hidden = false;
  };
  // アプリを評価する(2026-10-21 マーケ施策): ストアのレビュー画面を開く。Web(デモ)では出さない
  els.rateAppBtn.hidden = !reviewAvailable();
  els.rateAppBtn.onclick = async () => {
    note(els.rateAppNote, null);
    const r = await openStoreReview();
    if (!r.ok) note(els.rateAppNote, r.reason);
  };
  // 広告のプライバシー設定(v1.08・GDPR): 同意の対象の地域(英国など)の人にだけ出す。広告の初期化を待ってから判断
  whenAdsReady().then(() => {
    els.adPrivacyBtn.hidden = !privacyOptionsAvailable();
  });
  els.adPrivacyBtn.onclick = async () => {
    note(els.adPrivacyNote, null);
    const r = await openPrivacyOptions();
    if (!r.ok) note(els.adPrivacyNote, r.reason);
  };

  async function refresh() {
    const s = await ctx.stores.settings.get();
    els.reminderEnabled.checked = s.reminder.enabled;
    els.reminderTime.value = s.reminder.time;
    els.planReminderTime.value = s.planReminder.time;
    els.monthlyEnabled.checked = s.monthlySummary.enabled;
    els.streakBadge.checked = s.display.streakBadge;
    els.stampFeel.checked = s.display.stampFeel;
    renderTodayOrder(s.todayOrder);
    await Promise.all([refreshFolders(), refreshTags(), refreshLock(), refreshCharacters(), refreshThemes(), refreshLines()]);
  }

  // 初回ふりかえり時の「ロックを設定する」誘導から呼ばれる
  function openLockSetup() {
    document.getElementById('lock-group').open = true;
    els.lockSetup.hidden = false;
    els.lockSetup.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  // 設定タブから離れる・別アプリへ移るときにパスコード変更フォームを閉じる(2026-08-10 PD FB)。
  // 開いたまま放置されると、次に開いた人がパスコード再設定の画面に立てるように見えて不安になる
  function closeLockSetup() {
    els.lockPass1.value = '';
    els.lockPass2.value = '';
    els.lockQuestion.value = '';
    els.lockAnswer.value = '';
    note(els.lockSetupNote, null);
    els.lockSetup.hidden = true;
  }

  // 設定タブを離れたら開いていた項目もすべて畳む(2026-08-11 PD FB)。
  // 戻ってきたときに前回の展開状態が残っていると、目的の項目を探しにくい
  function collapseSections() {
    closeLockSetup();
    for (const d of document.querySelectorAll('#panel-settings details.settings-group')) d.open = false;
  }

  // 言語を切り替えて読み込み直したあと、言語の項目を開いて見せる(2026-10-14 PD FB「設定画面のままがいい」)
  function openLanguageSection() {
    const group = els.langChoices.closest('details');
    if (!group) return;
    group.open = true;
    group.scrollIntoView({ block: 'nearest' }); // 見えていれば動かさない(上の固定ヘッダーに潜らせない)
  }

  return { refresh, openLockSetup, closeLockSetup, collapseSections, openLanguageSection };
}
