/** Transport selection only. Native document and capability checks authorize each operation. */
export function inDaysideShell() {
  return typeof window !== 'undefined' && (Boolean(window.dayside)
    || /\bDaysideKiosk\/1\b/.test(window.navigator.userAgent));
}
