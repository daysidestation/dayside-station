import { useState, useEffect, useLayoutEffect, useCallback, useMemo, useRef } from 'react';
import { DaysideAPI } from "../../../../../frontend/src/lib/api.mjs";
import { forgetApiResources, isApiResourceFresh, onApiResourceRefused, peekApiResource, reportApiResourceRefusal } from "../../../../../frontend/src/lib/hooks/useApiResource.js";
import { useRefreshableRead } from '@/lib/hooks/useRefreshableRead.js';
import { onAnswersForgotten } from '../household/personsAnswers.js';
import { mediaLog } from "../logging/mediaLog.js";
import { noteShelfPanel, panelBases } from './shelfPanels.js';
import { buildPath, shelfUrl } from "./browsePath.js";

/** What a shelf says of itself beside its rows: what it is, its panels and the one these rows are. */
const shelfFacts = ({ shelf = null, panels = null, panel = null } = {}) => ({ shelf, panels, panel });

/**
 * A first answer as a page. A shelf names the sources that did not answer (`unavailable`): the page is
 * then `incomplete`, and with nothing from the others either it is a failed read, never an empty shelf.
 */
function firstPage(res, items) {
  const missing = res?.unavailable?.length > 0;
  return {
    items, total: typeof res?.total === 'number' ? res.total : 0, ...shelfFacts(res ?? undefined),
    incomplete: missing && items.length > 0,
    ...(missing && !items.length ? { error: Object.assign(new Error('No source of this shelf answered'), { transient: true }) } : {}),
  };
}

/** A first page a prefetch (browse/prefetchBrowse.js) already holds, fresh. */
function warmPage(url, attempt) {
  if (attempt !== 0 || !isApiResourceFresh(url)) return null;
  const res = peekApiResource(url);
  if (!res) return null;
  return { url, attempt, start: 0, ...firstPage(res, Array.isArray(res.items) ? res.items : EMPTY_ITEMS), warm: true };
}

// The rows of the last long lists, kept when their page is left: the way back to a row far down
// (Back from a film under S) shows them at once and reads only the rows around it again.
const KEPT_LISTS = 3;
const kept = new Map();
function keep(base, page) {
  kept.delete(base);
  kept.set(base, page);
  if (kept.size > KEPT_LISTS) kept.delete(kept.keys().next().value);
}
onAnswersForgotten(() => kept.clear());
// A restored list, its append and its hover preview share one grant. A
// different panel has its own base. Withdraw every mounted copy together.
const readers = new Set();
onApiResourceRefused((url, error) => {
  if (!/^api\/v1\/(library\/shelf|list)\//.test(url)) return;
  const base = url.replace(/take=\d+(&skip=\d+)?$/, '');
  if (base === url) return;
  const bases = panelBases(base);
  for (const name of bases) kept.delete(name);
  forgetApiResources(key => key !== url && bases.some(name => key.startsWith(name + 'take=')));
  for (const withdraw of readers) withdraw(bases, error);
});

async function readPage(url, signal) {
  const result = await DaysideAPI(url, {}, 'GET', { signal });
  if (result?.ok === false) throw Object.assign(new Error('List read failed'), { status: result.status, body: result });
  return result;
}

const idOf = (row) => String(row?.id ?? row?.itemId);
/** The page with these rows in their place, which is at most just behind its last row. */
const withRows = (page, from, rows) => ({ ...page, items: [...page.items.slice(0, from), ...rows, ...page.items.slice(from + rows.length)] });

// The shelf route's limit in one answer; the list route has none.
const SHELF_TAKE = 200;
const EMPTY_ITEMS = [];
const rowsOf = (res) => (Array.isArray(res?.items) ? res.items : EMPTY_ITEMS);
/** How many of the list are behind a page's last row. `start`: how many are above its first, not read yet. */
const endOf = (page) => page.start + page.items.length;
// How many pages of a long list are read at once, and how long one that failed waits before it is asked for again.
const AT_A_TIME = 3;
const AGAIN_MS = [500, 2000, 5000, 15000];
const pause = (ms, signal) => new Promise((resolve) => {
  const timer = setTimeout(resolve, ms);
  signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
});
/** The pages that hold the first `end` rows. The short one, if any, is the first: the others end where they meet. */
const pagesUpTo = (end) => {
  const pages = [];
  for (let to = end; to > 0; to -= SHELF_TAKE) pages.unshift({ skip: Math.max(0, to - SHELF_TAKE), rows: Math.min(SHELF_TAKE, to) });
  return pages;
};

/**
 * @param {number} [options.initialTake] - Rows to fetch in the FIRST request
 *   (never fewer than `take`). Returning to a list passes how many rows were
 *   loaded when the person left, so the row they came back to exists again.
 * @param {string|null} [options.focusedId] - The row they come back to.
 * @param {number|null} [options.focusedAt] - Its place in a shelf's list: read first when the rows are not in memory.
 * @param {Function} [options.onRowsAbove] - Before rows are put above those shown.
 * @param {string|null} [options.shelf] - A shelf of the Catalog by its key, in place of `path`.
 * @param {string|null} [options.panel] - Which of the shelf's panels; without it the server's first.
 * @param {Function} [options.onPageAppended] - Capture view state before the
 *   accepted append changes the rendered list.
 */
export function useListBrowse(path, { modifiers = {}, take = 50, initialTake = 0, focusedId = null, focusedAt = null, shelf = null, panel = null, onPageAppended, onRowsAbove } = {}) {
  const firstTake = Math.max(take, Number(initialTake) || 0);
  const base = shelf ? shelfUrl(shelf, { panel }) : `${buildPath(path, { modifiers })}?`;
  const atOnce = shelf ? Math.min(firstTake, SHELF_TAKE) : firstTake;
  const initialUrl = `${base}take=${firstTake}`;
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState(null);
  const [append, setAppend] = useState(null);
  // A page prefetched on hover paints at once: no skeleton, no second request.
  // One object for as long as it is shown: what is appended names the page it belongs to.
  const denied = result?.url === initialUrl && result.attempt === attempt && !!result.withdrawn;
  const keptPage = useMemo(() => {
    if (denied) return null;
    const was = attempt === 0 && firstTake > take ? kept.get(base) : null;
    return was?.items.length >= firstTake ? { ...was, url: initialUrl, attempt } : null;
  }, [base, initialUrl, firstTake, take, attempt, denied]);
  const page = (result?.url === initialUrl && result.attempt === attempt ? result : null) ?? keptPage ?? warmPage(initialUrl, attempt);
  const items = page?.items ?? EMPTY_ITEMS;
  const total = page?.total ?? 0;
  const error = page?.error ?? null;
  const start = page?.start ?? 0;
  const list = `${attempt} ${initialUrl}`;
  const activeAppend = page && append?.list === list && append.url === `${base}take=${take}&skip=${start + items.length}` ? append : null;

  const latest = useRef(null);
  latest.current = page;

  const [refresh, setRefresh] = useState(null);
  const readFirst = useCallback(async (isCurrent, signal) => {
    if (denied) return;
    const ask = (rows, skip = 0) => readPage(`${base}take=${rows}${skip ? `&skip=${skip}` : ''}`, signal);
    const failed = (err) => mediaLog.loadFailed({ surface: 'browse', status: err?.status });
    /** One page of many: asked for again by itself until it comes, unless it is refused. Null when no longer wanted. */
    const askUntil = async (rows, skip) => {
      for (let tries = 0; ; tries += 1) {
        try {
          const res = await ask(rows, skip);
          return isCurrent() ? res : null;
        } catch (err) {
          if (!isCurrent()) return null;
          failed(err);
          if (reportApiResourceRefusal(initialUrl, err)) return null;
          if (err?.status >= 400 && err.status < 500 && ![408, 429].includes(err.status)) throw err;
          await pause(AGAIN_MS[Math.min(tries, AGAIN_MS.length - 1)], signal);
          if (!isCurrent()) return null;
        }
      }
    };
    /** Several pages, `AT_A_TIME` of them under way; `take` is given each in turn, whichever came first. */
    const askEach = async (pages, taken) => {
      const came = [];
      let asked = 0;
      let next = 0;
      const lane = async () => {
        while (asked < pages.length) {
          const at = asked;
          asked += 1;
          const res = await askUntil(pages[at].rows, pages[at].skip);
          if (!res) return;
          came[at] = res;
          while (came[next]) { taken(pages[next], came[next]); next += 1; }
        }
      };
      await Promise.all(Array.from({ length: AT_A_TIME }, lane));
    };
    const isThis = (now) => now?.url === initialUrl && now.attempt === attempt;
    setAppend(null);
    if (keptPage) {
      setResult(keptPage);
      setRefresh({ list, pending: true });
      try {
        // What was watched meanwhile shows around the row; a list that changed is read afresh, behind these rows.
        const at = keptPage.items.findIndex((row) => idOf(row) === String(focusedId));
        const from = Math.max(0, at - SHELF_TAKE / 2);
        const res = await ask(SHELF_TAKE, from);
        if (!isCurrent()) return;
        const fresh = rowsOf(res);
        const was = keptPage.items.slice(from, from + fresh.length);
        if (res?.total === keptPage.total && fresh.length > 0 && was.every((row, i) => idOf(row) === idOf(fresh[i]))) {
          setResult((now) => (isThis(now) ? withRows(now, from, fresh) : now));
          return;
        }
        // As many rows as are shown: none of them goes because the list was read again.
        const wanted = keptPage.items.length;
        let all = null;
        await askEach(pagesUpTo(wanted), (_page, answer) => {
          all = all ? { ...all, items: all.items.concat(rowsOf(answer)) } : { url: initialUrl, attempt, start: 0, ...firstPage(answer, rowsOf(answer)) };
        });
        if (!isCurrent() || !all) return;
        if (all.error) throw all.error;
        setResult((now) => {
          const read = new Set(all.items.map(idOf));
          const added = isThis(now) ? now.items.slice(wanted).filter((row) => !read.has(idOf(row))) : [];
          return { ...all, items: all.items.concat(added) };
        });
      } catch (err) {
        if (!isCurrent() || reportApiResourceRefusal(initialUrl, err)) return;
        failed(err);
        setRefresh({ list, failed: true });
      } finally {
        if (isCurrent()) setRefresh(now => now?.pending ? null : now);
      }
      return;
    }
    const warm = warmPage(initialUrl, attempt);
    setResult(warm);
    if (warm) return;
    try {
      // More is wanted than a shelf gives at once: the rows around the place come first, then those above them.
      let start = atOnce < firstTake ? Math.max(0, Math.min(focusedAt ?? firstTake, firstTake) - atOnce / 2) : 0;
      let res = await ask(atOnce, start);
      if (!isCurrent()) return;
      if (start > 0 && !rowsOf(res).length && res?.total > 0) {
        // The shelf became shorter: its end.
        start = Math.max(0, res.total - atOnce);
        res = await ask(atOnce, start);
        if (!isCurrent()) return;
      }
      const first = { url: initialUrl, attempt, start, ...firstPage(res, rowsOf(res)) };
      if (first.error) failed(first.error);
      setResult(first);
      if (first.error || !start) return;
      await askEach(pagesUpTo(start).reverse(), ({ skip }, answer) => {
        onRowsAbove?.();
        setResult((now) => {
          if (!isThis(now)) return now;
          const known = new Set(now.items.map(idOf));
          return { ...now, start: skip, items: rowsOf(answer).filter((row) => !known.has(idOf(row))).concat(now.items) };
        });
      });
    } catch (err) {
      if (!isCurrent()) return;
      if (reportApiResourceRefusal(initialUrl, err)) return;
      failed(err);
      setResult({ url: initialUrl, attempt, error: err });
    }
    // `focusedId` and `focusedAt` are read once, on the way back: another one is no other list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base, atOnce, firstTake, initialUrl, attempt, list, denied, keptPage, onRowsAbove]);
  const { reload: readInitialPage, cancel: cancelFirst } = useRefreshableRead(readFirst);
  useEffect(() => { readInitialPage(); }, [readInitialPage]);

  // Rows may be put in front of these, or read again, while more are on their way: the read is the list's, not the page's.
  const readMore = useCallback(async (isCurrent, signal) => {
    const from = latest.current;
    const end = from ? endOf(from) : 0;
    if (!from || from.error || from.url !== initialUrl || end >= from.total) return;
    const url = `${base}take=${take}&skip=${end}`;
    setAppend(current => ({ list, url, loading: true, error: current?.list === list && current.url === url ? current.error : null }));
    try {
      const res = await readPage(url, signal);
      if (!isCurrent()) return;
      const added = rowsOf(res);
      onPageAppended?.(added);
      setResult((now) => {
        const at = now?.url === from.url && now.attempt === from.attempt && !now.error ? now : from;
        // An empty slice ends this traversal even if the prior total is stale.
        return { ...withRows(at, end - at.start, added), total: added.length ? from.total : end };
      });
      setAppend(null);
    } catch (err) {
      if (!isCurrent() || reportApiResourceRefusal(url, err)) return;
      setAppend({ list, url, error: err, loading: false });
    }
  }, [base, take, initialUrl, list, onPageAppended]);
  const { poll: loadMore, cancel: cancelMore } = useRefreshableRead(readMore);

  // Keep the last header while changing panels, with the read it came from.
  const [header, setHeader] = useState(null);
  useLayoutEffect(() => {
    if (page && !page.error) {
      noteShelfPanel(shelf, panel, page);
      if (page.shelf) setHeader({ base, key: shelf, ...shelfFacts(page) });
    }
  }, [base, shelf, panel, page?.shelf, page?.panels, page?.panel, page?.error]);

  useLayoutEffect(() => {
    const withdraw = (bases, error) => {
      setHeader(previous => bases.includes(previous?.base) ? null : previous);
      if (!bases.includes(base)) return;
      cancelFirst();
      cancelMore();
      setAppend(null);
      setRefresh(null);
      setResult({ url: initialUrl, attempt, error, withdrawn: true });
    };
    readers.add(withdraw);
    return () => { readers.delete(withdraw); };
  }, [base, initialUrl, attempt, cancelFirst, cancelMore]);

  useLayoutEffect(() => { if (page && !page.error && !page.start && page.items.length > take) keep(base, page); }, [base, page, take]);

  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  useLayoutEffect(() => onAnswersForgotten(() => { setHeader(null); reload(); }), [reload]);
  return {
    previousHeader: header?.key === shelf ? header : null,
    items, start, total, loading: !page, error, answered: Boolean(page) && !error, incomplete: page?.incomplete === true,
    refreshing: refresh?.list === list && !!refresh.pending,
    refreshFailed: refresh?.list === list && !!refresh.failed,
    loadingMore: Boolean(activeAppend?.loading), appendError: activeAppend?.error ?? null,
    loadMore, reload, ...shelfFacts(page ?? undefined),
  };
}

export default useListBrowse;
