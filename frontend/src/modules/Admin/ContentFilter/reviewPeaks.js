import { useEffect, useMemo, useReducer } from 'react';
import { DaysideAPI } from '../../../lib/api.mjs';
import getLogger from '../../../lib/logging/Logger.js';
import { decodePeaks, overlaps } from '../shared/media/peaks.js';

/**
 * The waveform's data on the review page (Task 13): the clips of the film in review that have peaks
 * (`peaksUrl`, from GET /:rk/clips), their peaks fetched as the strip's window reaches them and kept
 * for the visit. Mirrors the encoding in the server's clipPeaks.mjs (v1: one byte per 1/rate s, the
 * loudest sample of the bin, square-rooted); the frontend never imports server code.
 * Reference: __docs/reference/core/content-filter-review-page.md (Timing strip → Waveform).
 */

let _logger;
const logger = () => (_logger ||= getLogger().child({ component: 'content-filter-review-peaks' }));

let ratingKey = null;
let clipList = [];
/** peaksUrl -> segment (loaded) */
const loadedByUrl = new Map();
/** peaksUrl -> true while in flight or after a failure: either way it is not asked for again */
const asked = new Set();
const listeners = new Set();
const notify = () => listeners.forEach((l) => l());

export const reviewPeaks = {
  /** Called by useReviewClips on every load, and with (null, []) on leave (which forgets the visit). */
  setClips(rk, clips) {
    const same = rk === ratingKey;
    ratingKey = rk ? String(rk) : null;
    clipList = Array.isArray(clips) ? clips.filter((c) => c?.peaksUrl) : [];
    if (!same || !ratingKey) { loadedByUrl.clear(); asked.clear(); }
    notify();
  },
  clips: () => clipList,
  loaded: (url) => loadedByUrl.get(url) || null,
};

/** The segments of the clips overlapping [from, to]; fetches each clip's peaks once. */
export function usePeaks(from, to, { api = DaysideAPI } = {}) {
  const [version, bump] = useReducer((n) => n + 1, 0);
  useEffect(() => { listeners.add(bump); return () => { listeners.delete(bump); }; }, []);
  useEffect(() => {
    for (const clip of clipList) {
      if (clip.start >= to || clip.end <= from || asked.has(clip.peaksUrl)) continue;
      asked.add(clip.peaksUrl);
      const rk = ratingKey;
      Promise.resolve().then(() => api(clip.peaksUrl)).then((json) => {
        if (rk !== ratingKey) return; // the film changed meanwhile
        const segment = decodePeaks(json);
        if (!segment) throw new Error('unreadable peaks');
        loadedByUrl.set(clip.peaksUrl, segment);
        logger().info('content-filter.review-peaks.loaded', { ratingKey: rk, name: clip.name, bins: segment.peaks.length });
        notify();
      }).catch((error) => {
        logger().warn('content-filter.review-peaks.load-failed', { ratingKey: rk, name: clip.name, error: error?.message });
      });
    }
  }, [from, to, api, version]);
  return useMemo(() => clipList
    .map((c) => loadedByUrl.get(c.peaksUrl))
    .filter((s) => s && overlaps(s, from, to))
    .sort((a, b) => a.start - b.start),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [from, to, version]);
}
