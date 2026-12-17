/**
 * Whether an on-screen mixer panel is open. While one is, it owns the
 * gamepad and the arrow keys: an app's own pad loop asks here and stands
 * aside, so one press never acts twice.
 */
let openCount = 0;
const listeners = new Set();

export function markMixerPanelOpen() {
  openCount += 1;
  listeners.forEach((fn) => fn());
  let released = false;
  return () => {
    if (released) return;
    released = true;
    openCount = Math.max(0, openCount - 1);
    listeners.forEach((fn) => fn());
  };
}

export const isMixerPanelOpen = () => openCount > 0;

export function subscribeMixerPanelOpen(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
