// What each shelf of a Browse index page holds: one small read per shelf
// (`GET /api/v1/list/<path>?take=3`: its total and its first three titles),
// six at a time, kept five minutes. GET only; nothing is played or recorded.
// A shelf whose read fails is treated as having nothing to show; it still opens.
// A shelf already known keeps what is known through a refresh that fails.
//
// The shelves of the Catalog's first page are also kept in this browser
// (`keepShelves`), so the next visit draws them at once and reads behind them.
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

// ---- What this browser remembers of the Catalog's first page.
const KEPT_KEY = 'media-app.catalog-shelves';
const KEPT_VERSION = 1;
const SAVE_MS = 400;
const kept = new Set();
let recalled = false;
let saveTimer = null;

const brief = ({ id, itemId, title, label, type, itemType, sourceType, thumbnail, metadata }) => ({
  id, itemId, title, label, type, itemType, sourceType, thumbnail, ...(metadata?.type ? { metadata: { type: metadata.type } } : {}),
});

function save() {
  clearTimeout(saveTimer);
  saveTimer = null;
  const shelves = [...kept].filter((url) => cache.has(url)).map((url) => {
    const { total, samples, items, folders } = cache.get(url).value ?? {};
    return [url, { total, samples, items: (items ?? []).map(brief), folders }];
  });
  try { localStorage.setItem(KEPT_KEY, JSON.stringify({ version: KEPT_VERSION, shelves })); } catch { /* no room or no storage: the next visit waits for the answer */ }
}
function saveSoon(url) { if (kept.has(url) && !saveTimer) saveTimer = setTimeout(save, SAVE_MS); }

/** Fills what is known with what the last visit saw. Each is out of date, so whoever shows one also reads it. */
export function recallShelves() {
  if (recalled) return;
  recalled = true;
  try {
    const saved = JSON.parse(localStorage.getItem(KEPT_KEY));
    if (saved?.version !== KEPT_VERSION) return;
    for (const [url, value] of saved.shelves) {
      if (!cache.has(url) && Array.isArray(value?.items) && Array.isArray(value.samples)) cache.set(url, { at: 0, value });
    }
  } catch { /* nothing usable was kept */ }
}

/** The shelves the next visit should know at once: exactly these. */
export function keepShelves(urls) {
  kept.clear();
  for (const url of urls) kept.add(url);
  saveSoon(urls[0]);
}

/** Takes in a list read elsewhere (the root's own page). */
export function putShelf(url, response) {
  cache.set(url, { at: Date.now(), value: summaryOf(response) });
  saveSoon(url);
}

/** What is known of a shelf now, however old. */
export const knownShelf = (url) => cache.get(url)?.value ?? null;

/** Drops everything remembered: the reader may no longer see it. */
export function forgetShelves() {
  kept.clear();
  cache.clear();
  try { localStorage.removeItem(KEPT_KEY); } catch { /* no storage */ }
}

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
        saveSoon(url);
        publish(url, value);
      })
      .catch((error) => {
        mediaLog.shelfSummaryFailed({ url, error: error?.message ?? String(error) });
        // Not kept: the next reader asks again. Whoever waits hears that nothing came.
        const known = cache.get(url)?.value;
        publish(url, known ? { ...known, refreshFailed: true } : NO_ANSWER);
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
 * like the summaries: `{ items, total, settled }`. `refreshFailed`: the rows are
 * the ones already known, because the latest read failed.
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
  return { refreshFailed: !!current.value?.refreshFailed, reload: () => {
    setState({ url, value: knownShelf(url), settled: cache.has(url) });
    retry();
  }, error: current.value?.failed, data: current.value?.failed ? null : current.value, items: current.value?.items ?? null, total: current.value?.total ?? 0, settled: current.settled };
}

/** Tests only. */
export function resetShelfSummaries() {
  cache.clear();
  listeners.clear();
  queue.length = 0;
  queued.clear();
  kept.clear();
  clearTimeout(saveTimer);
  saveTimer = null;
  recalled = false;
}
