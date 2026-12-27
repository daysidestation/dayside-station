import { useSyncExternalStore } from 'react';

/**
 * Content on a touch screen that always offers its own controls and way out (a document reader) says so here,
 * and the screen shell draws no bar over it. The two do not know each other.
 */
let holds = 0;
const listeners = new Set();
const change = (by) => { holds += by; listeners.forEach((listener) => listener()); };

/** Returns the release. */
export function holdOwnControls() {
  let held = true;
  change(1);
  return () => { if (held) { held = false; change(-1); } };
}

const subscribe = (listener) => { listeners.add(listener); return () => listeners.delete(listener); };

/** Whether the content on this page has its own controls now. */
export const useOwnControls = () => useSyncExternalStore(subscribe, () => holds > 0, () => false);
