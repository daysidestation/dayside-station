// The screen this browser chose last on a split play button (SplitPlay.jsx), so that the next thing goes there too.
// Dispatch's popout and the screen-sharing window share it: whoever works in the office sends to the office.
const KEY = 'dayside.screen.last';

export function rememberScreen(deviceId) {
  try { globalThis.localStorage?.setItem(KEY, deviceId); } catch { /* blocked: the first screen is offered each time */ }
}

export function lastScreen() {
  try { return globalThis.localStorage?.getItem(KEY) ?? null; } catch { return null; }
}

/** The one to offer: the person's own computer for something to read (`own`), else the last one chosen, else the station's own choice, else the first. One that cannot be used is passed over. */
export function offeredScreen(screens, last) {
  const usable = screens.filter(screen => !screen.disabled);
  return usable.find(({ own }) => own) ?? usable.find(({ deviceId }) => deviceId === last) ?? usable.find(({ isDefault }) => isDefault) ?? usable[0] ?? screens[0] ?? null;
}
