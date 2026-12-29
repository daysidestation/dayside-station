import { getDeviceId } from '../../../../../../frontend/src/lib/deviceIdentity.js';

/**
 * A screen read from across the room, worked with a remote. A household screen is one, even when it is a computer
 * with a mouse plugged in and whatever its page is scaled to, unless it is a small one with touch or its app says that
 * somebody sits at it (`__DAYSIDE_NEAR`, the Mac app). Any other browser
 * is one when it is large and has no mouse and no touch.
 */
export const isFar = (box) => {
  if (typeof window === 'undefined' || window.__DAYSIDE_NEAR === true) return false;
  const touch = window.navigator?.maxTouchPoints > 0;
  if (getDeviceId().startsWith('fleet:')) return !touch || box.width >= 1600;
  return box.width >= 1600 && !touch && window.matchMedia?.('(pointer: coarse), (pointer: none)')?.matches === true;
};
