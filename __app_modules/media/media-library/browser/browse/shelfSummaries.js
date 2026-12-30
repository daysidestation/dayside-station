// What each shelf of a Browse index page holds: one small read per shelf
// (`GET /api/v1/list/<path>?take=3`: its total and its first three titles),
// six at a time, kept five minutes. GET only; nothing is played or recorded.
// A shelf whose read fails is treated as having nothing to show; it still opens.
// A shelf already known keeps what is known through a refresh that fails.
//
// The shelves of the Catalog's first page are also kept in this browser
// (`keepShelves`), so the next visit draws them at once and reads behind them.
// They belong to the person who was signed in: another person, or a sign-out,
// drops them before anything is drawn (`claimShelves`).
import { useEffect, useState, useReducer } from 'react';
import { DaysideAPI } from "../../../../../frontend/src/lib/api.mjs";
import { subscribeToken } from '@/lib/auth.js';
import mediaLog from "../logging/mediaLog.js";
import { inTime } from "../shared/waits.jsx";
import { isShelfRow, summaryOf, summaryUrl } from "./shelfModel.js";
import { OVERVIEW_URL, overviewOf } from "../catalog/overview.js";

// What a reader hears when the read failed: nothing to show, and that it failed.
const NO_ANSWER = Object.freeze({ total: 0, samples: [], items: [], folders: false, failed: true });

const valueOf = (url, response) => (url === OVERVIEW_URL ? overviewOf(response) : summaryOf(response));

const FRESH_MS = 5 * 60_000;
const AT_ONCE = 6;

const cache = new Map(); // url -> { at, value }
const listeners = new Map(); // url -> Set<fn>
const queue = [];
const queued = new Set();
const latest = new Map(); // url -> its newest read: an older one that answers late is not taken in
let running = 0;
let era = 0; // one per person: an answer asked for in another era is not taken in

// ---- What this browser remembers of the Catalog's first page.
const KEPT_KEY = 'media-app.catalog-shelves';
const KEPT_VERSION = 2;
const SAVE_MS = 400;
const kept = new Set();
let person = null; // whose shelves these are; null: nobody is known, so nothing is kept
let saveTimer = null;

const brief = ({ id, itemId, title, label, type, itemType, sourceType, thumbnail, metadata }) => ({
  id, itemId, title, label, type, itemType, sourceType, thumbnail, ...(metadata?.type ? { metadata: { type: metadata.type } } : {}),
});

function save() {
  clearTimeout(saveTimer);
  saveTimer = null;
  if (person === null) return;
  const shelves = [...kept].filter((url) => cache.has(url)).map((url) => {
    const { total, samples, items, folders } = cache.get(url).value ?? {};
    return [url, { total, samples, items: (items ?? []).map(brief), folders }];
  });
  try { localStorage.setItem(KEPT_KEY, JSON.stringify({ version: KEPT_VERSION, person, shelves })); } catch { /* no room or no storage: the next visit waits for the answer */ }
}
function saveSoon(url) { if (kept.has(url) && !saveTimer) saveTimer = setTimeout(save, SAVE_MS); }

/**
 * Says who is reading, before anything is drawn. A new reader drops what the last
 * one saw; then what this same person saw on the last visit is known again. Each
 * such shelf is out of date, so whoever shows one also reads it.
 */
export function claimShelves(reader) {
  if (reader === null || reader === person) return;
  if (person !== null) forgetShelves();
  person = reader;
  try {
    const saved = JSON.parse(localStorage.getItem(KEPT_KEY));
    if (!saved) return;
    if (saved.version !== KEPT_VERSION || saved.person !== reader) { localStorage.removeItem(KEPT_KEY); return; }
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

/** Drops everything remembered: the reader may no longer see it, or is no longer the one it was read for. */
export function forgetShelves() {
  era += 1;
  person = null;
  clearTimeout(saveTimer);
  saveTimer = null;
  kept.clear();
  cache.clear();
  queue.length = 0;
  queued.clear();
  try { localStorage.removeItem(KEPT_KEY); } catch { /* no storage */ }
}

function publish(url, value) {
  for (const fn of listeners.get(url) ?? []) fn(value);
}

function ask(url) {
  if (queued.has(url)) return;
  queued.add(url);
  queue.push(url);
}

// Another person at an open page: what it shows goes, and is asked for again.
subscribeToken(() => {
  forgetShelves();
  for (const [url, readers] of listeners) {
    if (!readers.size) continue;
    publish(url, null);
    ask(url);
  }
  pump();
});

function pump() {
  while (running < AT_ONCE && queue.length) {
    const url = queue.shift();
    const asked = era;
    const mine = {};
    latest.set(url, mine);
    const current = () => asked === era && latest.get(url) === mine;
    running += 1;
    // Taken in whenever it comes, also after its time was up and it counted as failed.
    const answer = Promise.resolve().then(() => DaysideAPI(url)).then((response) => {
      if (!current()) return;
      const value = valueOf(url, response);
      cache.set(url, { at: Date.now(), value });
      saveSoon(url);
      publish(url, value);
    });
    inTime(answer)
      .catch((error) => {
        if (!current()) return;
        mediaLog.shelfSummaryFailed({ url, error: error?.message ?? String(error) });
        // Not kept: the next reader asks again. Whoever waits hears that nothing came.
        const known = cache.get(url)?.value;
        publish(url, known ? { ...known, refreshFailed: true } : NO_ANSWER);
      })
      .finally(() => {
        if (asked === era) queued.delete(url);
        running -= 1;
        pump();
      });
  }
}

/** Ask for one shelf; `fn(summary)` hears `{ total, samples, folders }`, and null when what it heard no longer holds. */
export function watchShelf(url, fn) {
  if (!listeners.has(url)) listeners.set(url, new Set());
  listeners.get(url).add(fn);
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < FRESH_MS) fn(hit.value);
  else {
    ask(url);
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
    const stop = watchShelf(url, (value) => { if (live) setState({ url, value, settled: value !== null }); });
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
  person = null;
}
