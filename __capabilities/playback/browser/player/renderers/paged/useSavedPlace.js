import { useCallback, useEffect, useRef } from 'react';
import { DaysideAPI } from '../../../../../../frontend/src/lib/api.mjs';

const SAVE_AFTER_MS = 1000;

/**
 * Keeps a document's place in the station's progress store, as a page number
 * (`seconds` is the page, `duration` the page count: the store's own words).
 *
 * Returns a function to call with each place. The page a document opens on is
 * not saved, so opening an article does not move a place kept elsewhere in the
 * issue; the first turn does. Turns are saved once they pause, and on close.
 */
export function useSavedPlace(contentId) {
  const state = useRef({ opened: null, turned: false, pending: null, timer: null });
  const colon = typeof contentId === 'string' ? contentId.indexOf(':') : -1;
  const path = colon > 0
    ? `api/v1/content/progress/${encodeURIComponent(contentId.slice(0, colon))}/${encodeURIComponent(contentId.slice(colon + 1))}`
    : null;

  const flush = useCallback(() => {
    const now = state.current;
    clearTimeout(now.timer);
    now.timer = null;
    if (!now.pending || !path) return;
    const { page, pageCount } = now.pending;
    now.pending = null;
    // A place that failed to save is not worth an error on screen: the next turn saves again.
    Promise.resolve(DaysideAPI(path, { seconds: page, duration: pageCount })).catch(() => {});
  }, [path]);

  useEffect(() => () => flush(), [flush]);

  return useCallback((place) => {
    const now = state.current;
    if (!path || !Number.isSafeInteger(place?.page) || !(place.pageCount > 0)) return;
    if (now.opened == null) { now.opened = place.page; return; }
    if (!now.turned && place.page === now.opened) return;
    now.turned = true;
    now.pending = { page: place.page, pageCount: place.pageCount };
    clearTimeout(now.timer);
    now.timer = setTimeout(flush, SAVE_AFTER_MS);
  }, [path, flush]);
}
