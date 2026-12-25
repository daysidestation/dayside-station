/**
 * The picture a screen is keeping under everything (see ScreenActionHandler), across a reload of its
 * page. The preset is kept whole, so the reload needs no server to put the picture back.
 */
export const BACKDROP_KEPT_MS = 12 * 60 * 60_000;
const KEY = 'screen.backdrop';

export function keepBackdrop(id, preset, store = globalThis.sessionStorage) {
  try { store.setItem(KEY, JSON.stringify({ id, preset, at: Date.now() })); } catch { /* a blocked store only loses it on a reload */ }
}
export function forgetBackdrop(store = globalThis.sessionStorage) {
  try { store.removeItem(KEY); } catch { /* nothing was kept */ }
}
/** @returns {{ id: string, preset: object } | null} */
export function keptBackdrop(store = globalThis.sessionStorage) {
  try {
    const { id, preset, at } = JSON.parse(store.getItem(KEY)) ?? {};
    return typeof id === 'string' && preset && Date.now() - at < BACKDROP_KEPT_MS ? { id, preset } : null;
  } catch { return null; }
}
