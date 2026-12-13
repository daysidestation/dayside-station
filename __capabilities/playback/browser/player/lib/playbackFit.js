/**
 * How a picture meets the screen: `fit` (the whole picture, bars where the shapes
 * differ), `zoom` (fills the screen, edges cropped), `fill` (stretched to the screen).
 *
 * One value per screen, kept in this module and on `<html data-playback-fit>`; the
 * stylesheet (styles/playbackFit.scss) does the rest, so a Player needs no prop.
 * A phone sets it with the `fit` config setting and sends it along with a move, so
 * the picture looks the same on the screen it lands on.
 */
export const FIT_MODES = Object.freeze(['fit', 'zoom', 'fill']);
export const DEFAULT_FIT = 'fit';

const STORAGE_KEY = 'playback.fit';
const listeners = new Set();
let current = null;

export const isFitMode = (v) => FIT_MODES.includes(v);

function read() {
  try {
    const stored = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
    return isFitMode(stored) ? stored : DEFAULT_FIT;
  } catch { return DEFAULT_FIT; }
}

function paint(mode) {
  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.setAttribute('data-playback-fit', mode);
  }
}

export function getPlaybackFit() {
  if (current == null) { current = read(); paint(current); }
  return current;
}

/** Sets the screen's fit; returns false for a value that is not a fit mode. */
export function setPlaybackFit(mode) {
  if (!isFitMode(mode)) return false;
  getPlaybackFit();
  current = mode;
  paint(mode);
  try { if (typeof localStorage !== 'undefined') localStorage.setItem(STORAGE_KEY, mode); } catch { /* private mode */ }
  for (const listener of [...listeners]) {
    try { listener(mode); } catch { /* a listener never breaks the setting */ }
  }
  return true;
}

export function subscribePlaybackFit(listener) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Test seam. */
export function resetPlaybackFit() { current = null; listeners.clear(); }

// Apply the saved fit as soon as the module loads, so the first picture already has it.
if (typeof document !== 'undefined') getPlaybackFit();
