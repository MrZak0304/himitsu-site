// 「ご意見・ご要望を送る」(v1.18): メールアプリを開くための mailto: の URL を組み立てる。
// - 送るかどうかは利用者が決める。アプリからは何も送信しない(不変条件1)
// - 本文に入れるのは、案内の 1 行と、問い合わせの返事に要る情報(版・ビルドの種類・端末の種類・表示の言語)だけ。
//   日記の中身(本文・写真・タグ・日課・予定)は入れない

// 紹介ページ・プライバシーポリシーの「お問い合わせ」と同じ宛先
export const FEEDBACK_ADDRESS = 't.tool19920312@gmail.com';

// 本文の下に付ける情報の行。空の値の行は出さない。改行は 1 行にまとめる(行を足して本文を作り替えられないように)
function infoLines(info) {
  return info
    .filter((row) => Array.isArray(row) && String(row[1] ?? '').trim() !== '')
    .map(([label, value]) => `${String(label).trim()}: ${String(value).replace(/\s+/g, ' ').trim()}`);
}

// subject: 件名 / intro: 本文の頭の案内 / info: [ラベル, 値] の並び。文言は呼ぶ側が表示の言語で渡す
export function feedbackBody({ intro = '', info = [] } = {}) {
  const lines = infoLines(info);
  return [intro, '', '', ...(lines.length ? ['---', ...lines] : [])].join('\n');
}

export function feedbackMailto({ to = FEEDBACK_ADDRESS, subject = '', intro = '', info = [] } = {}) {
  // mailto: の改行は CRLF(RFC 6068)。encodeURIComponent は空白を %20 にする(+ にしない)
  const body = feedbackBody({ intro, info }).replace(/\n/g, '\r\n');
  return `mailto:${to}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}
