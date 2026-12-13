// UI配線のみ。ロジックは js/core/(ピュア)と js/store/(永続化)に置く(CLAUDE.md)。

import { BUILD, BASE_VARIANT, applyDevOverrides } from './build-flags.js';
import { injectIcons, HABIT_ICONS } from './icons.js';
import { initAds } from './ads.js';
import { todayKey } from './core/dates.js';
import { createEntriesStore } from './store/entries.js';
import { createTagsStore } from './store/tags.js';
import { createTagFoldersStore } from './store/tag-folders.js';
import { createPlansStore } from './store/plans.js';
import { createHabitsStore } from './store/habits.js';
import { createHabitLogsStore } from './store/habit-logs.js';
import { createSettingsStore } from './store/settings.js';
import { createImagePipeline } from './images.js';
import { createImageStore } from './store/images.js';
import { createBackupIO, cleanupBackupCache } from './backup-io.js';
import { syncReminder, syncMonthlySummary, syncPlanReminders, onNotificationTap } from './notifications.js';
import { monthlySummaryText, prevMonthOf, isLockActive } from './core/monthly-summary.js';
import { shouldRequestReview } from './core/review.js';
import { reviewAvailable, requestReview } from './review.js';
import { monthOfKey } from './core/dates.js';
import { initOnboarding } from './ui/onboarding.js';
import { takeReturnTo, followLocaleForBuiltinTags } from './ui/language.js';
import { createCardDialog } from './ui/card-dialog.js';
import { createMonthCardDialog } from './ui/month-card-dialog.js';
import { createStampPress } from './ui/stamp-press.js';
import { createPlanDialog } from './ui/plan-dialog.js';
import { createEmojiPicker } from './ui/emoji-picker.js';
import { createCardList } from './ui/card-list.js';
import { applyTheme, applyBackgroundImage } from './ui/theme.js';
import { initToday } from './ui/today.js';
import { initCalendar } from './ui/calendar.js';
import { initHabits } from './ui/habits.js';
import { initSettings } from './ui/settings.js';
import { createLockGuard } from './ui/lock-screen.js';
import { tr, applyDom } from './i18n/index.js';

// 画面の固定文言を端末の言語(または設定)に合わせる(日本語のときは何もしない。v1.06)
applyDom(document.body);

// --- グローバルエラー赤帯(最初に仕込む。実機報告のスクショにエラー文が写るように) ---
const errEl = document.getElementById('global-error');
function showGlobalError(message) {
  errEl.textContent = tr('エラーが発生しました: {0}', message);
  errEl.hidden = false;
}
window.addEventListener('error', (e) => showGlobalError(e.message));
window.addEventListener('unhandledrejection', (e) => showGlobalError(e.reason?.message ?? String(e.reason)));

const dev = applyDevOverrides(window.location);

// ネイティブ(Capacitor)ではマイグレーション→bootstrap→store生成の順を固定する(プランKTD2/KTD3)。
// 移行失敗時はWebViewストレージのまま通常起動を継続し、次回起動で自動再試行する。
async function initNativeStorage() {
  if (!window.Capacitor?.isNativePlatform?.()) return null;
  const overlay = document.getElementById('loading-overlay');
  const overlayText = document.getElementById('loading-text');
  overlayText.textContent = tr('データを準備しています…');
  overlay.hidden = false;
  try {
    const native = await import('./store/native-adapter.js');
    const backend = native.capacitorBackend();
    const webIdb = createImageStore(); // 移行元(WebViewのIndexedDB)
    const migration = await native.runMigration({
      backend,
      webStorage: window.localStorage,
      idbStore: webIdb,
    });
    const storage = native.createNativeStorage({ backend, onError: showGlobalError });
    await storage.bootstrap();
    const imageStore = createImageStore(native.createFilesystemImageBackend({ backend }));
    if (migration.migrated && (migration.missing?.length ?? 0) > 0) {
      showGlobalError(native.MESSAGES.missingImages(migration.missing.length));
    }
    // pause時に未書き込みをflush(@capacitor/app)。visibilitychangeも保険で使う
    const App = window.Capacitor.Plugins?.App;
    App?.addListener?.('appStateChange', ({ isActive }) => {
      if (!isActive) storage.flush();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) storage.flush();
    });
    return { storage, imageStore };
  } catch (err) {
    showGlobalError(tr('データの引っ越しに失敗しました。空き容量を確認してください(次回起動時に自動で再試行します)。'));
    return null; // 今回はWebViewストレージで続行
  } finally {
    overlay.hidden = true;
  }
}

async function main() {
  const nativeInit = await initNativeStorage();
  const pipeline = createImagePipeline(nativeInit?.imageStore);

  // 開発用リセットフック(localhost限定。build-flags.js 側でガード済み)
  if (dev.reset) {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith('diary-')) localStorage.removeItem(key);
    }
    await pipeline.store.clear().catch(() => {});
    // ワンショット化: reload で再リセットされないよう ?reset=1 をURLから除去(variant等は残す)
    const url = new URL(window.location.href);
    url.searchParams.delete('reset');
    history.replaceState(null, '', url);
  }

  injectIcons();

  // PROTOTYPEバッジはWebプロトタイプ(PD確認用デモ)だけの表示。
  // free/paid の配布ビルドはストアに出る本番なので出さない。
  if (BASE_VARIANT === 'web') document.getElementById('proto-badge').hidden = false;

  const nativeStorage = nativeInit?.storage ?? undefined;
  const stores = {
    entries: createEntriesStore(nativeStorage),
    tags: createTagsStore(nativeStorage),
    tagFolders: createTagFoldersStore(nativeStorage),
    habits: createHabitsStore(nativeStorage),
    habitLogs: createHabitLogsStore(nativeStorage),
    settings: createSettingsStore(nativeStorage),
    plans: createPlansStore(nativeStorage), // 予定(v1.06)。記録とは別
  };
  await followLocaleForBuiltinTags(stores); // 表示の言語が自動で変わっても定番タグの名前が付いてくる(v1.10)
  const backupIO = createBackupIO();

  // --- 画面内ポップアップ(window.confirm/alert は使わない) ---
  const popup = document.getElementById('confirm-popup');
  const popupMsg = document.getElementById('confirm-message');
  const popupOk = document.getElementById('confirm-ok');
  const popupCancel = document.getElementById('confirm-cancel');
  function confirmPopup(message, { okLabel = tr('実行する'), cancelLabel = tr('やめる') } = {}) {
    return new Promise((resolve) => {
      popupMsg.textContent = message;
      popupOk.textContent = okLabel;
      popupCancel.textContent = cancelLabel;
      popup.hidden = false;
      popupOk.onclick = () => {
        popup.hidden = true;
        resolve(true);
      };
      popupCancel.onclick = () => {
        popup.hidden = true;
        resolve(false);
      };
    });
  }

  // --- 処理中オーバーレイ(position:fixed 全画面。教訓 scroll-miByouga) ---
  const overlay = document.getElementById('loading-overlay');
  const overlayText = document.getElementById('loading-text');
  function showLoading(text) {
    overlayText.textContent = text ?? tr('処理中…');
    overlay.hidden = false;
  }
  function hideLoading() {
    overlay.hidden = true;
  }

  // 日課アイコンの描画(内蔵SVG / 絵文字 / ユーザー画像)
  function renderHabitIcon(el, icon) {
    if (icon.type === 'emoji') {
      el.textContent = icon.value;
    } else if (icon.type === 'image') {
      el.textContent = '';
      pipeline.store.get(icon.value).then((rec) => {
        if (!rec?.thumbBlob) return;
        const url = URL.createObjectURL(rec.thumbBlob);
        const img = document.createElement('img');
        img.alt = '';
        img.onload = () => URL.revokeObjectURL(url);
        img.src = url;
        el.replaceChildren(img);
      });
    } else {
      el.innerHTML = HABIT_ICONS[icon.value] ?? HABIT_ICONS.star;
    }
  }

  const ctx = {
    stores,
    pipeline,
    backupIO,
    variant: BUILD.variant,
    todayKey: () => todayKey(),
    confirm: confirmPopup,
    showLoading,
    hideLoading,
    renderHabitIcon,
  };

  const lock = createLockGuard(ctx);
  ctx.lock = lock;
  ctx.cardList = createCardList(ctx); // 日記内に保存したカードの一覧(v1.05)。きょう/日別詳細で共用
  ctx.cardDialog = createCardDialog(ctx); // きょうの1枚カード(v1.1)。きょう/ふりかえり詳細から開く
  ctx.monthCardDialog = createMonthCardDialog(ctx); // 月の1枚。ふりかえり(ロックの内側)から開く
  ctx.stampPress = createStampPress(); // スタンプを押す手ごたえ(にじみ・押しつけ・振動)。きょう・日付の編集・初回案内で共用
  ctx.planDialog = createPlanDialog(ctx); // 予定の追加・編集(v1.06)。きょう/ふりかえり詳細から開く
  ctx.emojiPicker = createEmojiPicker(); // 絵文字のポップアップ(2026-10-27)。タグ・できごとの「🎉▾」から開く

  const habitsUI = initHabits(ctx);
  ctx.renderCharacter = habitsUI.renderCharacter;
  ctx.reactCharacter = habitsUI.reactCharacter;
  ctx.reactAllDone = habitsUI.reactAllDone;

  // ストアの評価ダイアログ(2026-10-21 マーケ施策): 記録した日が 7 日に達した日の保存の直後に 1 回だけ。
  // タグを続けて押している途中に出さないよう、最後の保存から少し待ち、文字の入力中なら次の保存まで見送る
  const REVIEW_DELAY_MS = 2500;
  let reviewTimer = null;
  const scheduleReviewCheck = () => {
    if (!reviewAvailable()) return;
    clearTimeout(reviewTimer);
    reviewTimer = setTimeout(async () => {
      const el = document.activeElement;
      if (el && (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT')) return;
      const [s, entriesMap] = await Promise.all([stores.settings.get(), stores.entries.all()]);
      if (!shouldRequestReview({ entriesMap, today: todayKey(), requested: s.review.requested })) return;
      await stores.settings.merge({ review: { requested: true } }); // 先に記録する(失敗しても 2 回目は呼ばない)
      await requestReview();
    }, REVIEW_DELAY_MS);
  };

  // 保存確認(2026-08-10 PD FB): トースト+キャラの一言で「記録できた」を明示する
  const saveToast = document.getElementById('save-toast');
  let saveToastTimer = null;
  ctx.notifySaved = async ({ diary = true } = {}) => {
    if (diary) scheduleReviewCheck();
    saveToast.classList.add('show');
    clearTimeout(saveToastTimer);
    saveToastTimer = setTimeout(() => saveToast.classList.remove('show'), 1500);
    const s = await stores.settings.get();
    const lines = s.characterLines.saved ?? [];
    if (lines.length > 0) habitsUI.sayLine(lines[Math.floor(Math.random() * lines.length)]);
  };
  ctx.refreshHabits = habitsUI.refresh;
  const todayUI = initToday(ctx);
  ctx.refreshToday = todayUI.refresh;
  const calendarUI = initCalendar(ctx);
  ctx.refreshDetail = calendarUI.refreshDetail; // カード保存後に開いている日別詳細を描き直す(v1.05)
  ctx.refreshCalendar = calendarUI.refresh; // 予定の追加後にカレンダーのマスを描き直す(v1.06)
  const settingsUI = initSettings(ctx);

  const initialSettings = await stores.settings.get();
  ctx.stampPress.setEnabled(initialSettings.display.stampFeel);
  applyTheme(initialSettings, BUILD.variant);
  applyBackgroundImage(initialSettings, BUILD.variant, pipeline.store).catch(() => {});
  initAds();
  // ネイティブ: 通知スケジュールの再同期と、共有後に残ったバックアップ平文コピーの掃除
  syncReminder(initialSettings.reminder).catch(() => {});
  cleanupBackupCache().catch(() => {});

  // 月のまとめ通知(v1.1): 起動のたびに「前月」の集計で文面を作り直してスケジュールする
  ctx.syncMonthly = async ({ requestPermission = false } = {}) => {
    const s = await stores.settings.get();
    const mo = monthOfKey(todayKey());
    const { year, month } = prevMonthOf(mo.year, mo.month);
    const [entriesMap, habitLogsMap, habits, tags] = await Promise.all([
      stores.entries.all(), stores.habitLogs.all(), stores.habits.list(), stores.tags.list({ includeHidden: true }),
    ]);
    const body = monthlySummaryText({ entriesMap, habitLogsMap, habits, tagNameOf: new Map(tags.map((t) => [t.id, t.name])), year, month, locked: isLockActive(s.lock) });
    return syncMonthlySummary(s.monthlySummary.enabled, body, { requestPermission });
  };
  ctx.syncMonthly().catch(() => {});

  // 予定のお知らせ(v1.16): 起動・アプリに戻ったとき・予定の保存/削除・バックアップの取り込みで予約し直す。
  // 1 本の Promise につないで 1 つずつ走らせ、走り始めにストアから読み直す(重なると消した予定の通知が残るため)
  let planReminderChain = Promise.resolve();
  ctx.syncPlanReminders = () => {
    planReminderChain = planReminderChain
      .then(async () => syncPlanReminders(await stores.plans.all()))
      .catch(() => ({ ok: false }));
    return planReminderChain;
  };
  ctx.syncPlanReminders();

  // --- タブ切替(hidden属性で統一: KTD1)。ふりかえりは進入ガード(R10) ---
  const panels = {
    today: document.getElementById('panel-today'),
    habits: document.getElementById('panel-habits'),
    calendar: document.getElementById('panel-calendar'),
    settings: document.getElementById('panel-settings'),
  };
  const navButtons = [...document.querySelectorAll('.nav-item')];
  const charLayer = document.getElementById('character-layer');
  let currentTab = 'today';

  async function selectTab(name) {
    if (name === 'calendar') {
      // 初回のふりかえり進入時に一度だけロック設定を確認する(2026-08-09 PD FB)
      const s = await stores.settings.get();
      if (!s.lock.enabled && !s.lock.prompted) {
        await stores.settings.merge({ lock: { ...s.lock, prompted: true } });
        const wants = await confirmPopup(
          tr('ふりかえり(過去の記録)を開くときにロックをかけますか?あとから設定タブでいつでも変更できます。'),
          { okLabel: tr('ロックを設定する'), cancelLabel: tr('今はしない') },
        );
        if (wants) {
          await selectTab('settings');
          settingsUI.openLockSetup();
          return;
        }
      }
      if (!(await lock.requestUnlock())) {
        return selectTab('today');
      }
    }
    // 設定タブを離れるときはパスコード変更フォームを閉じる(開きっぱなしにしない)
    if (currentTab === 'settings' && name !== 'settings') settingsUI.collapseSections();
    currentTab = name;
    for (const btn of navButtons) btn.classList.toggle('active', btn.dataset.tab === name);
    for (const [key, panel] of Object.entries(panels)) panel.hidden = key !== name;
    charLayer.hidden = !(name === 'today' || name === 'habits');
    window.scrollTo(0, 0);
    if (name === 'today') await todayUI.refresh();
    else if (name === 'habits') await habitsUI.refresh();
    else if (name === 'calendar') await calendarUI.refresh();
    else await settingsUI.refresh();
  }

  for (const btn of navButtons) {
    btn.onclick = () => selectTab(btn.dataset.tab);
  }
  ctx.selectTab = selectTab; // きょうの日課の「編集 ›」から日課タブへ(v1.09)

  ctx.refreshAll = async () => {
    await selectTab(currentTab);
    await habitsUI.renderCharacter();
  };

  // タグの使用日ジャンプ(U4)。ふりかえり(ロックの内側)へ入り、対象日を開く。
  // ロック解除に失敗したら selectTab が today へ戻すので、その場合は開かない。
  ctx.goToDate = async (dateKey) => {
    if (!dateKey) return;
    await selectTab('calendar');
    if (currentTab === 'calendar') await calendarUI.openAt(dateKey);
  };

  // --- 再ロックと日跨ぎ(KTD7・R10) ---
  let lastDay = todayKey();
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      lock.relock();
      // 過去日の写真を出したまま離席させない(ロックの趣旨)。ただしリワード広告の表示中は離席ではない
      // (ネイティブの全画面広告で document が hidden になる。閉じると編集が消える=2026-10-12 PD FB)
      if (!ctx.cardDialog.adInProgress?.()) ctx.cardDialog.close();
      ctx.monthCardDialog.close(); // 過去の月を出したまま離席させない
      settingsUI.collapseSections(); // 入力途中のパスコードを残したまま離席させない
      // 別アプリへ移るときは「きょう」に戻す(2026-08-10 PD FB)。
      // 戻るたびにロック解除を求められる煩わしさが消え、アプリスイッチャーの
      // サムネイルに過去の記録が残らない副次効果もある(ロックの趣旨に沿う)
      if (currentTab === 'calendar') selectTab('today');
    } else {
      ctx.syncPlanReminders(); // 戻ったら近い分から予約し直す(日跨ぎ・上限 40 件の繰り上げ)
      const nowDay = todayKey();
      if (nowDay !== lastDay) {
        lastDay = nowDay;
        if (currentTab === 'today' || currentTab === 'habits') selectTab(currentTab);
      }
    }
  });
  window.addEventListener('pagehide', () => lock.relock());

  // 通知タップ: 月のまとめ→ふりかえりの前月(ロック中はロック画面が先=不変条件3)。リマインダー・予定のお知らせ→きょう
  onNotificationTap(async (kind) => {
    if (kind === 'monthly-summary') {
      const mo = monthOfKey(todayKey());
      const { year, month } = prevMonthOf(mo.year, mo.month);
      await selectTab('calendar');
      if (currentTab === 'calendar') await calendarUI.showMonth(year, month);
    } else {
      await selectTab('today');
    }
  });

  await selectTab('today');
  // 設定で言語を切り替えて読み込み直したときは、設定の言語の項目に戻す(2026-10-14 PD FB)
  if (takeReturnTo() === 'settings-lang') {
    await selectTab('settings');
    settingsUI.openLanguageSection();
  }

  // 初回起動の案内(v1.1): データが無い初回だけ。最後にタグを押すと当日の記録になる
  await initOnboarding(ctx, { onDone: () => selectTab('today') });

  // スモークテスト用フック。ストアに出る free/paid ビルドには入れない
  // (日記データを触れるAPIを配布物へ露出させない。PROTOTYPEバッジと同じ扱い)
  if (BASE_VARIANT === 'web') {
    window.appState = {
      BUILD,
      stores,
      pipeline,
      ctx,
      selectTab,
      get currentTab() {
        return currentTab;
      },
    };
  }
}

main().catch((e) => showGlobalError(e?.message ?? String(e)));
