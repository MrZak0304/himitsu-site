// 「スタンプを押す手ごたえ」の判定(ピュア・UI非依存)。
// タグを押した・外したときに、どの動きを付けるか、振動するかを決める。動きそのものは CSS(css/style.css)、
// 振動は js/haptics.js。落ち着いたあとのタグはまっすぐ(傾きは動きの途中だけ。2026-10-12 PD FB)。

export const STAMP_MOTION_IN = 'in'; // 押した: にじみ+押しつけ
export const STAMP_MOTION_OUT = 'out'; // 外した: 小さく縮んで戻る
export const STAMP_PENDING_MS = 2000; // 押してから、描き直したボタンに動きを付けるまで待てる長さ(保存が遅い端末のため)

// wasOn / isOn: 押す前・押したあとに「押してある」か。enabled: 設定「スタンプの手ごたえ」。
// reduceMotion: 端末の「視差効果を減らす」。オンなら動きは付けない(振動は付ける)
// 戻り値: { motion: 'in' | 'out' | null, haptic: boolean }
export function stampPressEffect({ wasOn = false, isOn = false, enabled = true, reduceMotion = false } = {}) {
  if (!enabled || wasOn === isOn) return { motion: null, haptic: false };
  if (isOn) return { motion: reduceMotion ? null : STAMP_MOTION_IN, haptic: true };
  return { motion: reduceMotion ? null : STAMP_MOTION_OUT, haptic: false };
}

// 覚えておいた「押したタグ」が、まだ動きを付けてよい新しさか
export function isPendingFresh(pending, now) {
  return !!pending && Number.isFinite(pending.at) && now - pending.at >= 0 && now - pending.at <= STAMP_PENDING_MS;
}
