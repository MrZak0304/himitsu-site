// 設定ストア。読み出し時に欠けた項目を既定値で埋め、数値を範囲検証する。
// パスコード・合言葉はハッシュのみ保持(平文フィールドを持たない)。

import { createKvStore } from './kv.js';
import { TODAY_BLOCKS, normalizeTodayOrder } from '../core/today-layout.js';
import { tr, trIn, N_, SUPPORTED_LOCALES } from '../i18n/index.js';
import { DEFAULT_HABIT_STAMP, normalizeHabitStampPrefs } from '../core/habit-stats.js';
import { STAMP_SHAPES, STAMP_COLORS } from '../core/stamp.js';
import { normalizeAdFreeGrants } from '../core/ad-free-grants.js';
import { normalizeRemindAt } from '../core/plans.js';

const KEY = 'diary-settings-v1';

// キャラクターのセリフ既定値(設定から編集可。空にすると既定に戻る)。原文(日本語)で持ち、表示の言語で訳す
const LINE_SOURCES = {
  joy: [N_('やっほー!'), N_('えへへ'), N_('きょうも書いてえらい!')],
  anger: [N_('むぅ!'), N_('ぷんぷん!')],
  sorrow: [N_('しょんぼり…'), N_('よしよしして…')],
  fun: [N_('るんるん♪'), N_('たのしい〜!'), N_('いっしょにがんばろう!')],
  allDone: [N_('全部達成!えらい!'), N_('ぜんぶできた!すごい!')],
  saved: [N_('記録できたよ!'), N_('きょうのこと、残したよ!')],
};
export const DEFAULT_LINES = Object.fromEntries(
  Object.entries(LINE_SOURCES).map(([k, srcs]) => [k, srcs.map((src) => tr(src))]),
);

// 保存されたセリフが「どれかの言語の既定のまま」か(利用者が編集していない)。
// 設定を一度保存するとその時の言語の既定セリフも一緒に保存されるため、言語を切り替えても
// 前の言語のセリフが残っていた(2026-10-18 開発リード指摘)。既定のままなら、いまの言語の既定で出す
function isDefaultLinesInAnyLocale(key, lines) {
  return SUPPORTED_LOCALES.some((l) => {
    const def = LINE_SOURCES[key].map((src) => trIn(l, src));
    return def.length === lines.length && def.every((v, i) => v === lines[i]);
  });
}

export const DEFAULT_SETTINGS = {
  lock: {
    enabled: false,
    prompted: false, // 初回ふりかえり時の「ロックしますか?」確認を済ませたか
    passcodeHash: null,
    salt: null,
    secretQuestion: '',
    secretAnswerHash: null,
    answerSalt: null,
  },
  reminder: { enabled: false, time: '21:00' },
  // 予定のお知らせ(v1.16): 予定で新しくお知らせをオンにするときの時刻の初期値。予約は予定ごとの remindAt で行う
  planReminder: { time: '08:00' },
  // 月のまとめ通知(v1.1): 毎月1日に前月のまとめをローカル通知。既定ON(ネイティブのみ実動作)
  monthlySummary: { enabled: true },
  // 表示設定(v1.1): きょう画面の「連続◯日」バッジ。既定ON(PD FB 2026-10-05: 非表示にもできるように)
  display: { streakBadge: true, stampFeel: true },
  // 初回起動の案内(v1.1)。done=false のときだけ出す。既存ユーザーは読み出し時に done 扱いへ移行する
  onboarding: { done: false },
  theme: 'shiro',
  character: { type: 'builtin', value: 'cat', position: 'right', enabled: true },
  customCharacters: [],
  characterLines: DEFAULT_LINES,
  customTheme: null,
  tagSlots: { base: 10, earned: 0 },
  // 広告なしのお試し期間(adMode='off'・v1.14)の「+1」を最後に使った日。タグとカードを別々に数える
  adFreeGrants: { tag: null, card: null },
  // 日課の達成スタンプ(v1.09): 前回選んだ連続/累計と形。次に貼るときの既定にする
  cardHabitStamp: { ...DEFAULT_HABIT_STAMP },
  // ストアの評価ダイアログ(2026-10-21 マーケ施策): 一度呼んだら true。2 回目以降は呼ばない
  review: { requested: false },
  // きょう画面の項目の並び(2026-10-28 PD)。項目 ID の配列。merge はトップレベル単位なので display とは別にする
  todayOrder: [...TODAY_BLOCKS],
};

const HEX_RE = /^#[0-9a-fA-F]{6}$/;

// ユーザー保存キャラの表情差分キー(ニュートラルは id の画像そのもの)
export const EXPRESSION_KEYS = ['joy', 'anger', 'sorrow', 'fun'];

function normalizeLines(raw) {
  const out = {};
  for (const k of Object.keys(DEFAULT_LINES)) {
    const src = Array.isArray(raw?.[k]) ? raw[k].filter((v) => typeof v === 'string' && v.trim() !== '') : [];
    out[k] = src.length > 0 && !isDefaultLinesInAnyLocale(k, src) ? src : [...DEFAULT_LINES[k]];
  }
  return out;
}

// 旧形式(画像IDの文字列)は {id, expressions:{}} へ移行して読む
function normalizeCustomCharacter(raw) {
  if (typeof raw === 'string') return { id: raw, expressions: {} };
  if (typeof raw !== 'object' || raw === null || typeof raw.id !== 'string') return null;
  const src = typeof raw.expressions === 'object' && raw.expressions !== null ? raw.expressions : {};
  const expressions = {};
  for (const k of EXPRESSION_KEYS) {
    if (typeof src[k] === 'string') expressions[k] = src[k];
  }
  return { id: raw.id, expressions };
}

// fresh=true は「保存された設定が無い初回起動」(kv.js の load が渡す)。初回のみ案内を出す判定に使う
function normalizeSettings(raw, { fresh = false } = {}) {
  if (typeof raw !== 'object' || raw === null) raw = {};
  const d = structuredClone(DEFAULT_SETTINGS);
  const lock = typeof raw.lock === 'object' && raw.lock !== null ? raw.lock : {};
  const reminder = typeof raw.reminder === 'object' && raw.reminder !== null ? raw.reminder : {};
  const character = typeof raw.character === 'object' && raw.character !== null ? raw.character : {};
  const tagSlots = typeof raw.tagSlots === 'object' && raw.tagSlots !== null ? raw.tagSlots : {};
  return {
    lock: {
      enabled: lock.enabled === true,
      prompted: lock.prompted === true,
      passcodeHash: typeof lock.passcodeHash === 'string' ? lock.passcodeHash : null,
      salt: typeof lock.salt === 'string' ? lock.salt : null,
      secretQuestion: typeof lock.secretQuestion === 'string' ? lock.secretQuestion : '',
      secretAnswerHash: typeof lock.secretAnswerHash === 'string' ? lock.secretAnswerHash : null,
      answerSalt: typeof lock.answerSalt === 'string' ? lock.answerSalt : null,
    },
    reminder: {
      enabled: reminder.enabled === true,
      time: /^\d{2}:\d{2}$/.test(reminder.time) ? reminder.time : d.reminder.time,
    },
    planReminder: {
      time: normalizeRemindAt(raw.planReminder?.time) ?? d.planReminder.time,
    },
    monthlySummary: {
      enabled: !(typeof raw.monthlySummary === 'object' && raw.monthlySummary !== null && raw.monthlySummary.enabled === false),
    },
    todayOrder: normalizeTodayOrder(raw.todayOrder),
    display: {
      streakBadge: !(typeof raw.display === 'object' && raw.display !== null && raw.display.streakBadge === false),
      // スタンプを押す手ごたえ(動きと振動)。項目が無い=これまでの利用者・古いバックアップ → オン
      stampFeel: !(typeof raw.display === 'object' && raw.display !== null && raw.display.stampFeel === false),
    },
    onboarding: {
      // 保存済み設定にこの項目が無い=v1.0 からの既存ユーザー → 案内済み扱い(更新で案内が出ない)。
      // 保存された設定が無い初回起動(fresh)のときだけ false。バックアップ取り込みも既存ユーザー扱い
      done: typeof raw.onboarding === 'object' && raw.onboarding !== null ? raw.onboarding.done === true : !fresh,
    },
    theme: typeof raw.theme === 'string' ? raw.theme : d.theme,
    character: {
      type: character.type === 'custom' ? 'custom' : 'builtin',
      value: typeof character.value === 'string' ? character.value : d.character.value,
      position: character.position === 'left' ? 'left' : 'right',
      // enabled=false でキャラクターを非表示にできる(既定は表示。2026-08-14 PD FB)
      enabled: character.enabled !== false,
    },
    customCharacters: Array.isArray(raw.customCharacters)
      ? raw.customCharacters.map(normalizeCustomCharacter).filter(Boolean)
      : [],
    characterLines: normalizeLines(raw.characterLines),
    customTheme:
      typeof raw.customTheme === 'object' && raw.customTheme !== null
        && HEX_RE.test(raw.customTheme.bg) && HEX_RE.test(raw.customTheme.accent)
        ? {
            bg: raw.customTheme.bg,
            accent: raw.customTheme.accent,
            // 背景画像(画像ストアのID)。有料版のみUIから設定。未設定は null
            bgImage: typeof raw.customTheme.bgImage === 'string' ? raw.customTheme.bgImage : null,
            // 膜の濃さ 0〜1(可読性用スクリム)。範囲外は 0.45 に丸める
            overlay:
              Number.isFinite(raw.customTheme.overlay)
                ? Math.max(0, Math.min(1, raw.customTheme.overlay))
                : 0.45,
            // パネルの不透明度 0.2〜1(小さいほど背景がよく透ける)。範囲外は 0.88 に丸める。
            // 下限 0.2 まで下げられ、背景画像をしっかり見せられる(2026-08-11 PD FB)。
            panelAlpha:
              Number.isFinite(raw.customTheme.panelAlpha)
                ? Math.max(0.2, Math.min(1, raw.customTheme.panelAlpha))
                : 0.88,
          }
        : null,
    tagSlots: {
      base: Number.isInteger(tagSlots.base) && tagSlots.base >= 0 ? tagSlots.base : d.tagSlots.base,
      earned: Number.isInteger(tagSlots.earned) && tagSlots.earned >= 0 ? tagSlots.earned : 0,
    },
    adFreeGrants: normalizeAdFreeGrants(raw.adFreeGrants),
    cardHabitStamp: normalizeHabitStampPrefs(raw.cardHabitStamp, STAMP_SHAPES.map((sh) => sh.id), STAMP_COLORS.map((c) => c.id)),
    review: {
      requested: typeof raw.review === 'object' && raw.review !== null && raw.review.requested === true,
    },
  };
}

export function createSettingsStore(storage) {
  const kv = createKvStore({ key: KEY, fallback: DEFAULT_SETTINGS, normalize: normalizeSettings, storage });

  return {
    async get() {
      return kv.load();
    },
    // トップレベルのセクション単位で差し替え(深いマージはしない)
    async merge(partial) {
      const next = normalizeSettings({ ...kv.load(), ...partial });
      kv.save(next);
      return next;
    },
    async replaceAll(settings) {
      kv.save(normalizeSettings(settings));
    },
  };
}
