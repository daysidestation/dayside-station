import { useState, useEffect, useCallback, useMemo } from 'react';
import { DaysideAPI } from "../../../../../frontend/src/lib/api.mjs";
import { isApiResourceFresh, peekApiResource } from "../../../../../frontend/src/lib/hooks/useApiResource.js";
import { useRefreshableRead } from '@/lib/hooks/useRefreshableRead.js';
import { onAnswersForgotten } from '../household/personsAnswers.js';
import { mediaLog } from "../logging/mediaLog.js";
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
  return { url, attempt, ...firstPage(res, Array.isArray(res.items) ? res.items : EMPTY_ITEMS), warm: true };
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
const idOf = (row) => String(row?.id ?? row?.itemId);
/** The page with these rows in their place, which is at most just behind its last row. */
const withRows = (page, from, rows) => ({ ...page, items: [...page.items.slice(0, from), ...rows, ...page.items.slice(from + rows.length)] });

// The shelf route's limit in one answer; the list route has none.
const SHELF_TAKE = 200;
const EMPTY_ITEMS = [];

/**
 * @param {number} [options.initialTake] - Rows to fetch in the FIRST request
 *   (never fewer than `take`). Returning to a list passes how many rows were
 *   loaded when the person left, so the row they came back to exists again.
 * @param {string|null} [options.focusedId] - The row they come back to.
 * @param {string|null} [options.shelf] - A shelf of the Catalog by its key, in place of `path`.
 * @param {string|null} [options.panel] - Which of the shelf's panels; without it the server's first.
 * @param {Function} [options.onPageAppended] - Capture view state before the
 *   accepted append changes the rendered list.
 */
export function useListBrowse(path, { modifiers = {}, take = 50, initialTake = 0, focusedId = null, shelf = null, panel = null, onPageAppended } = {}) {
  const firstTake = Math.max(take, Number(initialTake) || 0);
  const base = shelf ? shelfUrl(shelf, { panel }) : `${buildPath(path, { modifiers })}?`;
  const atOnce = shelf ? Math.min(firstTake, SHELF_TAKE) : firstTake;
  const initialUrl = `${base}take=${firstTake}`;
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState(null);
  const [append, setAppend] = useState(null);
  // A page prefetched on hover paints at once: no skeleton, no second request.
  // One object for as long as it is shown: what is appended names the page it belongs to.
  const keptPage = useMemo(() => {
    const was = attempt === 0 && firstTake > take ? kept.get(base) : null;
    return was?.items.length >= firstTake ? { ...was, url: initialUrl, attempt } : null;
  }, [base, initialUrl, firstTake, take, attempt]);
  const page = (result?.url === initialUrl && result.attempt === attempt ? result : null) ?? keptPage ?? warmPage(initialUrl, attempt);
  const items = page?.items ?? EMPTY_ITEMS;
  const total = page?.total ?? 0;
  const error = page?.error ?? null;
  const nextUrl = `${base}take=${take}&skip=${items.length}`;
  const activeAppend = append?.page === page && append.url === nextUrl ? append : null;
  const hasMore = Boolean(page) && !error && items.length < total;

  const readFirst = useCallback(async (isCurrent, signal) => {
    const ask = (rows, skip = 0) => DaysideAPI(`${base}take=${rows}${skip ? `&skip=${skip}` : ''}`, {}, 'GET', { signal });
    /** The first `firstTake` rows, as a page; null when they are no longer wanted. */
    const readAll = async () => {
      const res = await ask(atOnce);
      if (!isCurrent()) return null;
      let items = Array.isArray(res?.items) ? res.items : EMPTY_ITEMS;
      const total = typeof res?.total === 'number' ? res.total : 0;
      // One request, unless more is wanted than a shelf gives at once.
      let more = atOnce < firstTake && items.length > 0;
      while (more && items.length < Math.min(firstTake, total)) {
        const next = await ask(Math.min(atOnce, firstTake - items.length), items.length);
        if (!isCurrent()) return null;
        more = next?.items?.length > 0;
        if (more) items = items.concat(next.items);
      }
      return { url: initialUrl, attempt, ...firstPage(res, items) };
    };
    setAppend(null);
    if (keptPage) {
      setResult(keptPage);
      try {
        // What was watched meanwhile shows around the row; a list that changed is read afresh, behind these rows.
        const at = keptPage.items.findIndex((row) => idOf(row) === String(focusedId));
        const from = Math.max(0, at - SHELF_TAKE / 2);
        const res = await ask(SHELF_TAKE, from);
        if (!isCurrent()) return;
        const fresh = Array.isArray(res?.items) ? res.items : EMPTY_ITEMS;
        const was = keptPage.items.slice(from, from + fresh.length);
        if (res?.total === keptPage.total && fresh.length > 0 && was.every((row, i) => idOf(row) === idOf(fresh[i]))) {
          setResult((now) => (now?.url === initialUrl && now.attempt === attempt ? withRows(now, from, fresh) : now));
          return;
        }
        const all = await readAll();
        if (all && !all.error) setResult(all);
      } catch (err) {
        if (isCurrent()) mediaLog.loadFailed({ surface: 'browse', path: shelf ?? path, error: err?.message });
      }
      return;
    }
    const warm = warmPage(initialUrl, attempt);
    setResult(warm);
    if (warm) return;
    try {
      const first = await readAll();
      if (!first) return;
      if (first.error) mediaLog.loadFailed({ surface: 'browse', path: shelf ?? path, error: first.error.message });
      setResult(first);
    } catch (err) {
      if (!isCurrent()) return;
      mediaLog.loadFailed({ surface: 'browse', path: shelf ?? path, error: err?.message });
      setResult({ url: initialUrl, attempt, error: err });
    }
    // `focusedId` is read once, on the way back: another one is no other list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base, atOnce, firstTake, initialUrl, attempt, path, shelf, keptPage]);
  const { reload: readInitialPage } = useRefreshableRead(readFirst);
  useEffect(() => { readInitialPage(); }, [readInitialPage]);

  const readMore = useCallback(async (isCurrent, signal) => {
    if (!hasMore) return;
    setAppend(current => ({
      page, url: nextUrl, loading: true,
      error: current?.page === page && current.url === nextUrl ? current.error : null,
    }));
    try {
      const res = await DaysideAPI(nextUrl, {}, 'GET', { signal });
      if (!isCurrent()) return;
      const added = Array.isArray(res?.items) ? res.items : EMPTY_ITEMS;
      onPageAppended?.(added);
      // The rows shown may have been read again meanwhile: these go behind them.
      setResult((now) => ({
        ...withRows(now?.url === page.url && now.attempt === page.attempt && !now.error ? now : page, page.items.length, added),
        // An empty slice ends this traversal even if the prior total is stale.
        total: added.length ? page.total : page.items.length,
      }));
      setAppend(null);
    } catch (err) {
      if (!isCurrent()) return;
      setAppend({ page, url: nextUrl, error: err, loading: false });
    }
  }, [page, nextUrl, hasMore, onPageAppended]);
  const { poll: loadMore } = useRefreshableRead(readMore);

  useEffect(() => { if (page && !page.error && page.items.length > take) keep(base, page); }, [base, page, take]);

  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  useEffect(() => onAnswersForgotten(reload), [reload]);
  return {
    items, total, loading: !page, error, answered: Boolean(page) && !error, incomplete: page?.incomplete === true,
    loadingMore: Boolean(activeAppend?.loading), appendError: activeAppend?.error ?? null,
    loadMore, reload, ...shelfFacts(page ?? undefined),
  };
}

export default useListBrowse;
