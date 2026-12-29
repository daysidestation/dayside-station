import { isPairedScreen } from './stationSession.js';

// Presentation only. Device grants always come from the server. The personal
// phone uses the same WebView as the shared tablets. URL flags cannot opt out.
export function isPublicDisplay() {
  if (typeof window === 'undefined') return false;
  const ua = window.navigator.userAgent;
  if (isPairedScreen() || /\bDaysideTerminal\//.test(ua)) return true;
  const id = window.dayside?.deviceId;
  return id !== 'phone' && Boolean(id || /\bDaysideKiosk\//.test(ua));
}
