// lib/openWindow.js
// One title in a window of its own: a temporary 16:9 screen on this computer (/content/<content-id> or /content/games/<system>/<game>). It is not one of the
// house's devices, and it is neither Play here nor Play on….
import { windowAddress } from '../../../../../frontend/src/lib/contentIdPath.js';
import { inPhoneApp } from '../../../../../frontend/src/lib/daysideKiosk.js';

const SHAPE = 16 / 9;
const WIDEST = 1600;
const NARROWEST = 640;

export { windowAddress };

/** The same title comes back to its own window. */
const nameOf = (contentId) => `dayside-window-${String(contentId).replace(/[^A-Za-z0-9]/g, '_')}`;

/** A 16:9 window that fits this display, in the middle of it. */
export function windowBox({ availWidth = 1280, availHeight = 800, availLeft = 0, availTop = 0 } = {}) {
  const width = Math.round(Math.max(NARROWEST, Math.min(WIDEST, availWidth * 0.75, availHeight * 0.8 * SHAPE)));
  const height = Math.round(width / SHAPE);
  return { width, height, left: Math.round(availLeft + (availWidth - width) / 2), top: Math.round(availTop + (availHeight - height) / 2) };
}

/** Whether there are windows here: a computer with a mouse, not a phone, a tablet or our phone app. */
export function hasWindows(win = window) {
  return !inPhoneApp() && win.matchMedia?.('(hover: hover) and (pointer: fine)')?.matches === true;
}

/** Opens it. Called straight from the press, or the browser blocks it. False when it did. */
export function openTitleWindow(contentId, win = window) {
  const { width, height, left, top } = windowBox(win.screen);
  const opened = win.open(windowAddress(contentId), nameOf(contentId), `popup,width=${width},height=${height},left=${left},top=${top}`);
  opened?.focus?.();
  return !!opened;
}
