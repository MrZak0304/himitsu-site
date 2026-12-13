// 振動の窓口。ネイティブ(iOS・Android)では @capacitor/haptics の軽い衝撃を 1 回返す。web では何もしない。
// 振動できないこと(部品が無い・端末の設定で切ってある・失敗)を理由に、記録の操作を止めない。通信はしない。

// 戻り値: 'native'(振動を頼んだ)/ 'none'(何もしなかった)
export function hapticTap() {
  try {
    const cap = globalThis.Capacitor;
    if (!cap?.isNativePlatform?.()) return 'none';
    const haptics = cap.Plugins?.Haptics;
    if (typeof haptics?.impact !== 'function') return 'none';
    Promise.resolve(haptics.impact({ style: 'LIGHT' })).catch(() => {});
    return 'native';
  } catch {
    return 'none';
  }
}
