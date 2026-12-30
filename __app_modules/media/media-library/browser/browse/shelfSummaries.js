// What each shelf of a Browse index page holds: one small read per shelf
// (`GET /api/v1/list/<path>?take=3`: its total and its first three titles),
// six at a time, kept five minutes. GET only; nothing is played or recorded.
// A shelf whose read fails is marked `failed`; it still opens. A failure that
// may pass (a server fault, no network) is asked again after a wait that grows,
// while somebody is on the page. An answer of "no such thing" (or another
// refusal) is remembered for an hour, or until the person changes, presses Retry
// or opens the shelf.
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
import { afterSeen, onReturn } from "../fleet/useConnection.js";
import { inTime } from "../shared/waits.jsx";
import { isStation, refusalOf } from "../shared/refusal.js";
import { isShelfRow, summaryOf, summaryUrl } from "./shelfModel.js";

// What a reader hears when the read failed: nothing to show, and that it failed.
const NO_ANSWER = Object.freeze({ total: 0, samples: [], items: [], folders: false, failed: true });

const FRESH_MS = 5 * 60_000;
const AT_ONCE = 6;

// The waits before a failed read is made again; the last one repeats.
const ASK_AGAIN_MS = [10_000, 30_000, 60_000, FRESH_MS];

// How long a refusal is believed, by the clock: a page left open overnight asks again.
const REFUSED_MS = 60 * 60_000;

const cache = new Map(); // url -> { at, value }
const failures = new Map(); // url -> { times, final, until, cancel }: `cancel` ends the wait, null once it is over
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

// 4xx says something of the request, which stays the same; these two only say "not now".
const isFinal = (status) => status >= 400 && status < 500 && status !== 408 && status !== 429;

function clearFailure(url) {
  failures.get(url)?.cancel?.();
  failures.delete(url);
}
function clearFailures() { for (const url of [...failures.keys()]) clearFailure(url); }

function noteFailure(url, status) {
  const times = (failures.get(url)?.times ?? 0) + 1;
  clearFailure(url);
  const failure = { times, final: isFinal(status), status, until: 0, cancel: null };
  failures.set(url, failure);
  const askAgain = () => {
    failure.cancel = null;
    // With nobody there, the next reader asks.
    if (listeners.get(url)?.size) { ask(url); pump(); }
  };
  if (failure.final) {
    cache.delete(url);
    saveSoon(url);
    // Whether this viewer may see it is not a matter of time: a sign-in, or somebody coming back to the page, asks
    // again. A household screen has neither, so it waits as for any other refusal.
    if (refusalOf(failure) && !isStation()) { failure.cancel = onReturn(askAgain, 0); return; }
    failure.until = Date.now() + REFUSED_MS;
    failure.cancel = onceSeenAt(askAgain, failure.until);
    return;
  }
  failure.cancel = afterSeen(askAgain, ASK_AGAIN_MS[Math.min(times, ASK_AGAIN_MS.length) - 1]);
}

/** Runs `run` at a time of the clock, or when the page is next seen after it. Returns what calls it off. */
function onceSeenAt(run, at) {
  let timer;
  const look = () => {
    clearTimeout(timer);
    if (document.hidden) return;
    if (Date.now() >= at) { cancel(); run(); } else timer = setTimeout(look, at - Date.now());
  };
  const cancel = () => { clearTimeout(timer); document.removeEventListener('visibilitychange', look); };
  document.addEventListener('visibilitychange', look);
  look();
  return cancel;
}

/** A shelf was opened: a refusal remembered for it is forgotten, so its row is asked for again. */
export function openedShelf(url) {
  const shelf = (of) => of.split('?')[0];
  for (const [failed, failure] of [...failures]) if (failure.final && shelf(failed) === shelf(url)) clearFailure(failed);
}

/** What a reader hears of a shelf whose read failed. */
function failedValue(url) {
  const known = cache.get(url)?.value;
  return known ? { ...known, refreshFailed: true } : { ...NO_ANSWER, status: failures.get(url)?.status };
}

/** Takes in a list read elsewhere (the root's own page). */
export function putShelf(url, response) {
  clearFailure(url);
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
  clearFailures();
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
      const value = summaryOf(response);
      clearFailure(url);
      cache.set(url, { at: Date.now(), value });
      saveSoon(url);
      publish(url, value);
    });
    inTime(answer)
      .catch((error) => {
        if (!current()) return;
        mediaLog.shelfSummaryFailed({ url, error: error?.message ?? String(error) });
        noteFailure(url, error?.status);
        publish(url, failedValue(url));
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
  const failure = failures.get(url);
  if (failure?.cancel) fn(failedValue(url));
  else if (hit && Date.now() - hit.at < FRESH_MS) fn(hit.value);
  else {
    ask(url);
    pump();
  }
  return () => listeners.get(url)?.delete(fn);
}

/**
 * The summaries of a page's shelf rows, by row id: `{ [id]: { total, samples, folders } }`.
 * A row that is not a shelf or is not read yet has no entry; one whose read failed has `failed`.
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
    clearFailure(url);
    setState({ url, value: knownShelf(url), settled: cache.has(url) });
    retry();
  }, error: current.value?.failed, refusal: refusalOf(current.value), data: current.value?.failed ? null : current.value, items: current.value?.items ?? null, total: current.value?.total ?? 0, settled: current.settled };
}

/** Tests only. */
export function resetShelfSummaries() {
  cache.clear();
  clearFailures();
  listeners.clear();
  queue.length = 0;
  queued.clear();
  kept.clear();
  clearTimeout(saveTimer);
  saveTimer = null;
  person = null;
}
