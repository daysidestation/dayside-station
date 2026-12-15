import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { DaysideAPI } from '../../../lib/api.mjs';
import { decodePeaks, overlaps } from '../shared/media/peaks.js';

/**
 * The waveform under the Content Segments timing strip: the recording's peaks
 * (GET /admin/content/segments/peaks), asked for in windows of CHUNK_SEC aligned to multiples of
 * it, so the strip's window maps to a few fixed requests that cache for the visit. The server
 * reads the whole recording's audio once; until then it answers 202 and each pending window asks
 * again every POLL_MS. A 422 means no waveform for this recording: nothing more is asked and the
 * strip draws none (the editor works without it).
 *
 * `makeRecordingPeaksHook(contentId)` is the PeaksContext value: a hook `(from, to) => segments`,
 * one function per contentId for the visit (the rules of hooks need the same one every render),
 * with `status()` ('idle' | 'pending' | 'ready' | 'none') and `subscribe` for the strip's caption.
 */
export const CHUNK_SEC = 300; // under the server's 450 s clamp
export const POLL_MS = 3000;
const API = 'api/v1/admin/content/segments/peaks';

const hooks = new Map();

function createStore(contentId, api) {
  const chunks = new Map(); // index -> { state: 'loading'|'pending'|'ready'|'failed', segment? }
  const listeners = new Set();
  const timers = new Set();
  let status = 'idle';
  let version = 0;
  let dead = false;
  const notify = () => { version += 1; listeners.forEach((fn) => fn()); };
  const recompute = () => {
    if (status === 'none') return;
    const states = [...chunks.values()].map((c) => c.state);
    status = states.includes('ready') ? 'ready' : states.includes('pending') || states.includes('loading') ? 'pending' : 'idle';
  };
  const ask = (i) => {
    if (dead || status === 'none') return;
    chunks.set(i, { state: chunks.get(i)?.state === 'pending' ? 'pending' : 'loading' });
    const from = i * CHUNK_SEC;
    const path = `${API}?contentId=${encodeURIComponent(contentId)}&from=${from}&to=${from + CHUNK_SEC}`;
    Promise.resolve().then(() => api(path)).then((json) => {
      if (dead) return;
      if (json?.state === 'pending') {
        chunks.set(i, { state: 'pending' });
        const t = setTimeout(() => { timers.delete(t); ask(i); }, POLL_MS);
        timers.add(t);
      } else {
        const segment = decodePeaks(json);
        chunks.set(i, segment ? { state: 'ready', segment } : { state: 'failed' });
      }
      recompute(); notify();
    }).catch((err) => {
      if (dead) return;
      if (err?.status === 422) { status = 'none'; timers.forEach(clearTimeout); timers.clear(); chunks.clear(); }
      else chunks.set(i, { state: 'failed' });
      recompute(); notify();
    });
  };
  return {
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    version: () => version,
    status: () => status,
    want(from, to) {
      if (dead || status === 'none' || !(to > from)) return;
      let asked = false;
      for (let i = Math.max(0, Math.floor(from / CHUNK_SEC)); i * CHUNK_SEC < to; i += 1) if (!chunks.has(i)) { ask(i); asked = true; }
      if (asked) { recompute(); notify(); }
    },
    segments(from, to) {
      if (status === 'none') return [];
      return [...chunks.values()].filter((c) => c.segment && overlaps(c.segment, from, to)).map((c) => c.segment).sort((a, b) => a.start - b.start);
    },
    /** The visit is over: stop polling and drop what it read (a new visit asks again). */
    dispose() { dead = true; timers.forEach(clearTimeout); timers.clear(); chunks.clear(); status = 'idle'; },
    revive() { if (dead) { dead = false; notify(); } },
  };
}

/** One stable peaks hook per contentId (the PeaksContext value). */
export function makeRecordingPeaksHook(contentId, { api = DaysideAPI } = {}) {
  const key = String(contentId ?? '');
  if (hooks.has(key)) return hooks.get(key);
  const store = createStore(key, api);
  function useRecordingPeaksWindow(from, to) {
    const version = useSyncExternalStore(store.subscribe, store.version, store.version);
    useEffect(() => { if (key) store.want(from, to); }, [from, to, version]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    return useMemo(() => store.segments(from, to), [from, to, version]);
  }
  useRecordingPeaksWindow.status = store.status;
  useRecordingPeaksWindow.subscribe = store.subscribe;
  useRecordingPeaksWindow.dispose = store.dispose;
  useRecordingPeaksWindow.revive = store.revive;
  hooks.set(key, useRecordingPeaksWindow);
  return useRecordingPeaksWindow;
}

/** Forget every recording's peaks hook (tests). */
export function forgetRecordingPeaks() {
  hooks.forEach((h) => h.dispose());
  hooks.clear();
}

/** The page's peaks hook for `contentId`, and the waveform's status for its caption. */
export function useRecordingPeaks(contentId) {
  const hook = useMemo(() => makeRecordingPeaksHook(contentId), [contentId]);
  const status = useSyncExternalStore(hook.subscribe, hook.status, hook.status);
  // The visit: alive while the page is mounted (revived after a StrictMode re-run), dropped on leave.
  useEffect(() => { hook.revive(); return () => hook.dispose(); }, [hook]);
  return { hook, status };
}

export default useRecordingPeaks;
