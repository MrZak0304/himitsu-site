// 初回起動の3画面案内(v1.1 U5)。保存された設定が無い初回だけ出す(settings.onboarding.done)。
// 1「タグを押すだけ」 2「月カレンダーで振り返る」 3「ふりかえりはロックで守れる」→ 最後に定番タグを
// 1つ押すと当日の記録ができて「きょう」へ。スキップは常時可。図はすべてインラインSVG(不変条件7)。
// v1.06: 言語をまだ選んでいない(端末の言語に合わせている)ときは、最初に言語の確認画面を出す(2026-10-14 PD FB)。
// 別の言語を選ぶと読み込み直し、設定に残るので次は 1 枚目から始まる。

import { tr, applyDom, locale, getLanguagePreference } from '../i18n/index.js';
import { renderLanguageChoices, changeLanguage } from './language.js';

// 言語の画面の絵(地球儀)
const GLOBE_SVG = '<svg viewBox="0 0 200 120" aria-hidden="true"><g fill="none" stroke="var(--accent)" stroke-width="4"><circle cx="100" cy="60" r="44"/><ellipse cx="100" cy="60" rx="18" ry="44"/><path d="M56 60h88M62 38h76M62 82h76"/></g></svg>';

const SLIDES = [
  {
    title: tr('タグをポンと押すだけ'),
    body: tr('1日のおわりに「どんな日だった?」をタグでスタンプ。書かなくても日記が続きます。'),
    svg: '<svg viewBox="0 0 200 120" aria-hidden="true"><rect x="20" y="30" width="70" height="30" rx="15" fill="var(--accent)"/><text x="55" y="50" text-anchor="middle" font-size="13" fill="var(--accent-contrast)" font-weight="700">#まったり</text><rect x="100" y="30" width="80" height="30" rx="15" fill="var(--panel)" stroke="var(--accent)" stroke-width="2"/><text x="140" y="50" text-anchor="middle" font-size="13" fill="var(--accent)" font-weight="700">#がんばった</text><rect x="40" y="70" width="90" height="30" rx="15" fill="var(--panel)" stroke="var(--accent)" stroke-width="2"/><text x="85" y="90" text-anchor="middle" font-size="13" fill="var(--accent)" font-weight="700">#おでかけ</text><g stroke="#ffd166" stroke-width="4" stroke-linecap="round"><path d="M92 22l8-10"/><path d="M100 36l12-4"/></g></svg>',
  },
  {
    title: tr('月カレンダーでひと目で振り返り'),
    body: tr('一押し写真とタグがカレンダーに並びます。タグのランキングや日課の達成も見られます。'),
    svg: `<svg viewBox="0 0 200 120" aria-hidden="true"><rect x="30" y="10" width="140" height="100" rx="10" fill="var(--panel)" stroke="var(--panel-edge)" stroke-width="2"/>${[0,1,2,3,4,5,6].map((c)=>[0,1,2].map((r)=>`<rect x="${38+c*19}" y="${26+r*26}" width="16" height="22" rx="3" fill="${(c+r)%3===0?'var(--accent)':'var(--bg)'}" opacity="${(c+r)%3===0?'0.85':'1'}"/>`).join('')).join('')}</svg>`,
  },
  {
    title: tr('ふりかえりはロックで守れます'),
    body: tr('過去の記録はパスコードや指紋・顔認証で保護できます。日記はすべてこの端末の中だけに保存されます。'),
    svg: `<svg viewBox="0 0 200 120" aria-hidden="true"><rect x="70" y="50" width="60" height="50" rx="10" fill="var(--accent)"/><path d="M82 50v-12a18 18 0 0 1 36 0v12" fill="none" stroke="var(--accent)" stroke-width="8" stroke-linecap="round"/><circle cx="100" cy="75" r="7" fill="var(--accent-contrast)"/></svg>`,
  },
];

export async function initOnboarding(ctx, { onDone } = {}) {
  const s = await ctx.stores.settings.get();
  if (s.onboarding.done) return false;
  const root = document.getElementById('onboarding');
  const fig = document.getElementById('onboarding-figure');
  const title = document.getElementById('onboarding-title');
  const body = document.getElementById('onboarding-body');
  const dots = document.getElementById('onboarding-dots');
  const tagsEl = document.getElementById('onboarding-tags');
  const tagsHint = document.getElementById('onboarding-tags-hint');
  const next = document.getElementById('onboarding-next');
  const skip = document.getElementById('onboarding-skip');
  const langs = document.getElementById('onboarding-langs');
  let idx = getLanguagePreference() === 'auto' ? -1 : 0; // -1 = 言語の確認画面

  async function finish() {
    await ctx.stores.settings.merge({ onboarding: { done: true } });
    root.hidden = true;
    await onDone?.();
  }

  // 絵のタグの文字がチップ(直前の rect)からはみ出すときは幅に収める(英語のタグは長い。v1.06)。
  // 案内が隠れている間は実測できないので、文字数から幅を見積もる(全角 1em・半角 0.62em)
  function fitChipText(root) {
    for (const text of root.querySelectorAll('text')) {
      const rect = text.previousElementSibling;
      if (rect?.tagName !== 'rect') continue;
      const size = Number(text.getAttribute('font-size')) || 13;
      const est = [...(text.textContent ?? '')].reduce((w, ch) => w + (ch.charCodeAt(0) > 0xff ? 1 : 0.62), 0) * size;
      const max = Number(rect.getAttribute('width')) - 10;
      if (est > max) {
        text.setAttribute('textLength', String(max));
        text.setAttribute('lengthAdjust', 'spacingAndGlyphs');
      }
    }
  }

  function renderLanguageStep() {
    fig.innerHTML = GLOBE_SVG;
    title.textContent = tr('言語 / Language');
    body.textContent = tr('使う言語を選んでください。あとから設定でも変えられます。');
    dots.hidden = true;
    tagsEl.hidden = true;
    tagsHint.hidden = true;
    langs.hidden = false;
    next.textContent = tr('つぎへ');
    renderLanguageChoices(langs, {
      ids: ['ja', 'en', 'ko', 'zh-Hans', 'es', 'pt-BR'],
      current: locale(),
      // 今と同じ言語なら設定は「端末の言語に合わせる」のまま。違う言語なら設定に残して読み込み直す
      onPick: async (id) => {
        if (id !== locale()) await changeLanguage(ctx, id);
      },
    });
  }

  async function render() {
    if (idx < 0) {
      renderLanguageStep();
      return;
    }
    langs.hidden = true;
    dots.hidden = false;
    const slide = SLIDES[idx];
    fig.innerHTML = slide.svg;
    applyDom(fig); // 絵の中のタグ(#まったり など)も訳す
    fitChipText(fig);
    title.textContent = slide.title;
    body.textContent = slide.body;
    dots.replaceChildren(
      ...SLIDES.map((_, i) => {
        const d = document.createElement('span');
        d.className = `dot${i === idx ? ' on' : ''}`;
        return d;
      }),
    );
    const last = idx === SLIDES.length - 1;
    tagsEl.hidden = !last;
    tagsHint.hidden = !last;
    next.textContent = last ? tr('あとで押す') : tr('つぎへ');
    if (last) {
      // 定番タグから3つ。押すと当日の記録になって「きょう」へ(初日の記録を作る)
      const tags = (await ctx.stores.tags.list({ includeHidden: false })).slice(0, 3);
      tagsEl.replaceChildren(
        ...tags.map((tag) => {
          const b = document.createElement('button');
          b.className = 'tag-stamp';
          b.textContent = tag.name;
          b.onclick = async () => {
            const today = ctx.todayKey();
            const cur = (await ctx.stores.entries.get(today))?.tags ?? [];
            // 案内を閉じたあとのきょう画面で、押したタグに手ごたえの動きが付く(振動はここで)
            ctx.stampPress?.press({ tagId: tag.id, wasOn: cur.includes(tag.id), isOn: true });
            if (!cur.includes(tag.id)) await ctx.stores.entries.upsert(today, { tags: [...cur, tag.id] });
            await finish();
            ctx.notifySaved?.();
          };
          return b;
        }),
      );
    }
  }

  next.onclick = async () => {
    if (idx < SLIDES.length - 1) {
      idx += 1;
      await render();
    } else {
      await finish();
    }
  };
  skip.onclick = finish;
  await render();
  root.hidden = false;
  return true;
}
