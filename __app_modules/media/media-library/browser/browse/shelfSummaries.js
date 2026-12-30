// What each shelf of a Browse index page holds: one small read per shelf
// (`GET /api/v1/list/<path>?take=3`: its total and its first three titles),
// six at a time, kept five minutes. GET only; nothing is played or recorded.
// A shelf whose read fails is treated as having nothing to show; it still opens.
import { useEffect, useState, useReducer } from 'react';
import { DaysideAPI } from "../../../../../frontend/src/lib/api.mjs";
import mediaLog from "../logging/mediaLog.js";
import { isShelfRow, summaryOf, summaryUrl } from "./shelfModel.js";

// What a reader hears when the read failed: nothing to show, and that it failed.
const NO_ANSWER = Object.freeze({ total: 0, samples: [], items: [], folders: false, failed: true });

const FRESH_MS = 5 * 60_000;
const AT_ONCE = 6;

const cache = new Map(); // url -> { at, value }
const listeners = new Map(); // url -> Set<fn>
const queue = [];
const queued = new Set();
let running = 0;

function publish(url, value) {
  for (const fn of listeners.get(url) ?? []) fn(value);
}

function pump() {
  while (running < AT_ONCE && queue.length) {
    const url = queue.shift();
    running += 1;
    Promise.resolve()
      .then(() => DaysideAPI(url))
      .then((response) => {
        const value = summaryOf(response);
        cache.set(url, { at: Date.now(), value });
        publish(url, value);
      })
      .catch((error) => {
        mediaLog.shelfSummaryFailed({ url, error: error?.message ?? String(error) });
        // Not kept: the next reader asks again. Whoever waits hears that nothing came.
        publish(url, NO_ANSWER);
      })
      .finally(() => {
        queued.delete(url);
        running -= 1;
        pump();
      });
  }
}

/** Ask for one shelf; `fn(summary)` hears `{ total, samples, folders }`. */
export function watchShelf(url, fn) {
  if (!listeners.has(url)) listeners.set(url, new Set());
  listeners.get(url).add(fn);
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < FRESH_MS) fn(hit.value);
  else if (!queued.has(url)) {
    queued.add(url);
    queue.push(url);
    pump();
  }
  return () => listeners.get(url)?.delete(fn);
}

/**
 * The summaries of a page's shelf rows, by row id: `{ [id]: { total, samples, folders } }`.
 * A row that is not a shelf, is not read yet, or whose read failed has no entry.
 */
export function useShelfSummaries(rows) {
  const wanted = (rows ?? []).filter(isShelfRow).map((row) => [String(row.id ?? row.itemId), summaryUrl(row)]);
  const key = wanted.map(([id]) => id).join('\u001f');
  const [heard, setHeard] = useState({});
  useEffect(() => {
    if (!wanted.length) return undefined;
    const stops = wanted.map(([id, url]) => watchShelf(url, (value) => {
      setHeard((prev) => (prev[url] === value ? prev : { ...prev, [url]: value }));
    }));
    return () => stops.forEach((stop) => stop());
    // `key` names the rows; `wanted` is rebuilt every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const out = {};
  for (const [id, url] of wanted) {
    const value = heard[url] ?? cache.get(url)?.value ?? null;
    if (value) out[id] = value;
  }
  return out;
}

/**
 * The rows of one shelf (the featured source's libraries), read once and kept
 * like the summaries: `{ items, total, settled }`.
 */
export function useShelfRows(url) {
  const [attempt, retry] = useReducer(n => n + 1, 0);
  const [state, setState] = useState(() => ({ url, value: url ? cache.get(url)?.value ?? null : null, settled: !url || cache.has(url) }));
  useEffect(() => {
    if (!url) return undefined;
    let live = true;
    const stop = watchShelf(url, (value) => { if (live) setState({ url, value, settled: true }); });
    return () => { live = false; stop(); };
  }, [url, attempt]);
  const current = state.url === url ? state : { value: url ? cache.get(url)?.value ?? null : null, settled: !url || cache.has(url) };
  return { reload: () => {
    setState({ url, value: null, settled: false });
    retry();
  }, error: current.value?.failed, data: current.value?.failed ? null : current.value, items: current.value?.items ?? null, total: current.value?.total ?? 0, settled: current.settled };
}

/** Tests only. */
export function resetShelfSummaries() {
  cache.clear();
  listeners.clear();
  queue.length = 0;
  queued.clear();
}
