/** Transport selection only. Native document and capability checks authorize each operation. */
export function inDaysideShell() {
  return typeof window !== 'undefined' && (Boolean(window.dayside)
    || /\bDaysideKiosk\/1\b/.test(window.navigator.userAgent));
}

/** Whether this page is shown by the household's phone app: its page bridge names the device. */
export function inPhoneApp() {
  return typeof window !== 'undefined' && window.dayside?.deviceId === 'phone';
}
