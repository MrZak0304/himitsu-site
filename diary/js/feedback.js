// 「ご意見・ご要望を送る」の窓口(v1.18)。メールアプリを開くだけで、アプリからは何も送信しない。
// 本文に付けるのは、版・ビルドの種類・端末の種類・表示の言語だけ(日記の中身は入れない)。

import { feedbackMailto, FEEDBACK_ADDRESS } from './core/feedback.js';
import { buildLabel } from './ads.js';
import { tr, locale } from './i18n/index.js';

export { FEEDBACK_ADDRESS };

// アプリの版(例: 1.18 (202612130900))。ネイティブだけ。Web(デモ)や取れないときは空
export async function appVersionLabel() {
  if (!window.Capacitor?.isNativePlatform?.()) return '';
  try {
    const info = await window.Capacitor.Plugins?.App?.getInfo?.();
    if (!info?.version) return '';
    return info.build ? `${info.version} (${info.build})` : String(info.version);
  } catch {
    return '';
  }
}

function platformLabel() {
  const p = window.Capacitor?.getPlatform?.() ?? 'web';
  return { ios: 'iOS', android: 'Android', web: 'Web' }[p] ?? p;
}

export function feedbackUrl(version = '') {
  return feedbackMailto({
    subject: tr('ポンとにっき へのご意見'),
    intro: tr('(ここにご意見をお書きください)'),
    info: [
      [tr('アプリの版'), version],
      [tr('ビルドの種類'), buildLabel()],
      [tr('端末の種類'), platformLabel()],
      [tr('表示の言語'), locale()],
    ],
  });
}
