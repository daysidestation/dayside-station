/**
 * The part of the film that this screen shows (shared/contracts/media/picture.mjs), for a remote that zooms and moves.
 *
 * It belongs to the film: the video player says which film it draws (`drawPicture`), a new one starts whole, and with
 * none drawn there is nothing to report or to set. `<html data-playback-near>` and three properties carry it to
 * styles/playbackPicture.scss, as with playbackFit.js.
 */
import { WHOLE_PICTURE, heldPicture, isPictureView } from '@shared-contracts/media/picture.mjs';

/** A player that is rebuilt for the same film within this time (a recovery) keeps its picture. */
const KEEP_MS = 30_000;
const listeners = new Set();
let drawn = null;
let last = null;

// The browser of an old screen may not know these two properties; it then offers no zoom.
const able = () => typeof CSS !== 'undefined' && Boolean(CSS.supports?.('scale', '2') && CSS.supports('translate', '1% 1%'));

function paint(view) {
  const root = globalThis.document?.documentElement;
  if (!root) return;
  if (!view || view.zoom === 1) return root.removeAttribute('data-playback-near');
  root.style.setProperty('--picture-zoom', String(view.zoom));
  root.style.setProperty('--picture-x', `${(0.5 - view.x) * view.zoom * 100}%`);
  root.style.setProperty('--picture-y', `${(0.5 - view.y) * view.zoom * 100}%`);
  root.setAttribute('data-playback-near', '');
}

function changed() {
  paint(drawn?.view);
  for (const listener of [...listeners]) {
    try { listener(); } catch { /* a listener never breaks the setting */ }
  }
}

/** The view of the film that is drawn; null while none is, or where the browser cannot do it. */
export const getPlaybackPicture = () => drawn?.view ?? null;

/** A player draws this film. Returns what ends it. */
export function drawPicture(contentId) {
  if (!able()) return () => {};
  const kept = last?.contentId === contentId && Date.now() - last.at < KEEP_MS ? last.view : null;
  const mine = { contentId, view: (drawn?.contentId === contentId && drawn.view) || kept || WHOLE_PICTURE };
  drawn = mine;
  changed();
  return () => {
    if (drawn !== mine) return;
    last = { contentId, view: mine.view, at: Date.now() };
    drawn = null;
    changed();
  };
}

/** 'applied', 'invalid' for a value that is no view, or 'nothing' while no film is drawn. */
export function setPlaybackPicture(view) {
  if (!isPictureView(view)) return 'invalid';
  if (!drawn) return 'nothing';
  drawn.view = heldPicture(view);
  changed();
  return 'applied';
}

export function subscribePlaybackPicture(listener) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Test seam. */
export function resetPlaybackPicture() { drawn = null; last = null; listeners.clear(); paint(null); }
