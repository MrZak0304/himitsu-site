// 「スタンプを押す手ごたえ」の配線。きょう・日付の編集・初回案内で共用する(ctx.stampPress)。
// タグを押すと画面は一覧をまるごと描き直すので、押したボタンそのものは残らない。
// 押したタグの id を覚えておき、描き直したあとの同じ id のボタンに動きのクラスを付ける。

import { stampPressEffect, isPendingFresh, STAMP_MOTION_IN } from '../core/stamp-press.js';
import { hapticTap } from '../haptics.js';

const END_NAMES = new Set(['stamp-ink', 'stamp-out']); // いちばん長いアニメーションが終わったらクラスを外す
const FALLBACK_MS = 700;

export function createStampPress({ haptic = hapticTap, now = () => Date.now() } = {}) {
  let enabled = true;
  let pending = null; // { tagId, motion, at }
  const stats = { haptics: 0, motions: 0, last: null }; // スモーク用

  function reduceMotion() {
    return !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
  }

  function play(el, motion) {
    const cls = `stamp-${motion}`;
    el.classList.remove('stamp-in', 'stamp-out');
    void el.offsetWidth; // 続けて押したときも、動きを最初からやり直す
    el.classList.add(cls);
    const off = () => el.classList.remove(cls);
    const onEnd = (e) => {
      if (!END_NAMES.has(e.animationName)) return;
      el.removeEventListener('animationend', onEnd);
      off();
    };
    el.addEventListener('animationend', onEnd);
    setTimeout(off, FALLBACK_MS);
  }

  return {
    setEnabled(v) {
      enabled = v !== false;
    },
    // タグを押した瞬間に呼ぶ。振動はここで返し、動きは描き直しのあとの apply() で付ける
    press({ tagId, wasOn, isOn }) {
      const effect = stampPressEffect({ wasOn, isOn, enabled, reduceMotion: reduceMotion() });
      if (effect.haptic) {
        stats.haptics += 1;
        haptic();
      }
      pending = effect.motion ? { tagId, motion: effect.motion, at: now() } : null;
      stats.last = { tagId, motion: effect.motion, haptic: effect.haptic };
      return effect;
    },
    // 描き直したあとに呼ぶ。containers の中の、押したタグと同じ id のボタンに動きを付ける
    apply(...containers) {
      if (!isPendingFresh(pending, now())) return 0;
      let n = 0;
      for (const root of containers) {
        if (!root) continue;
        for (const el of root.querySelectorAll('.tag-stamp[data-tag-id]')) {
          if (el.dataset.tagId !== pending.tagId) continue;
          if (pending.motion === STAMP_MOTION_IN && !el.classList.contains('on')) continue; // 保存できなかった等で押されていない
          play(el, pending.motion);
          n += 1;
        }
      }
      stats.motions += n;
      return n;
    },
    // 描き直しが最後まで終わったら呼ぶ(次の描き直しで同じ動きをくり返さない)
    done() {
      pending = null;
    },
    debug: () => ({ ...stats, enabled, pending: pending ? { ...pending } : null }),
  };
}
