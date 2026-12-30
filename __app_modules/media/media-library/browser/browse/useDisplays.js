// browse/useDisplays.js
// What the page On display reads: one tab, the other tabs behind it, and an opened
// shelf page by page. All through the shared resource cache, whose answers belong to
// the person signed in (displaysMemory.js).
import { useCallback, useEffect, useRef, useState } from 'react';
import { dataOutcome } from '@/lib/ui/dataOutcome.js';
import { peekApiResource, primeApiResource, readApiResource, useApiResource } from '../../../../../frontend/src/lib/hooks/useApiResource.js';
import { useVisibleRefresh } from '../../../../../frontend/src/lib/hooks/useVisibleRefresh.js';
import { householdResourceLogger } from '../household/useHousehold.js';
import mediaLog from '../logging/mediaLog.js';
import { ASK_AGAIN_MS, PAGE_SIZE, displayPath, displaysPath } from './displaysMemory.js';
import { useAskAgain } from './useAskAgain.js';

// An answer younger than this is not read again to go back to it.
const FRESH_MS = 10 * 60 * 1000;
const REFRESH_MS = 30 * 60 * 1000;
// Pictures that do not come hold up the other tabs no longer than this.
const PICTURES_MS = 4000;

/**
 * One tab. A `pending` answer with nothing in it is still loading; after the last time
 * of asking again it has failed. With shelves in it, those are shown meanwhile.
 * @param {string|null} asked - a tab's id; null for the first
 */
export function useDisplayTab(asked) {
  const read = useApiResource(displaysPath(asked), { swr: true, label: 'media-displays', logger: householdResourceLogger });
  const { gaveUp, retry } = useAskAgain(read);
  useVisibleRefresh({ intervalMs: REFRESH_MS, reload: read.poll });
  const page = read.data && (read.data.tab || !read.data.pending) ? read.data : null;
  const waiting = read.loading || (read.data?.pending === true && !gaveUp);
  const outcome = dataOutcome({ data: page, loading: waiting, error: read.error || gaveUp, isEmpty: ({ tab }) => !tab });
  useEffect(() => {
    // The first tab, or the first in place of one that is gone: known under its own address too.
    if (page?.tab && page.tab !== asked && !page.pending && !peekApiResource(displaysPath(page.tab))) primeApiResource(displaysPath(page.tab), page);
  }, [asked, page]);
  return { page, outcome, refreshFailed: Boolean(page && (read.error || gaveUp)), retry };
}

const saysSaveData = () => globalThis.navigator?.connection?.saveData === true;

function whenIdle(run) {
  if (typeof requestIdleCallback !== 'function') { setTimeout(run, 200); return; }
  requestIdleCallback(run, { timeout: 5000 });
}

/** Settles when the pictures now asked for under `root` have come or failed, or when it takes too long. */
function picturesIn(root) {
  const waiting = [...(root?.querySelectorAll('img') ?? [])].filter((img) => !img.complete);
  const each = waiting.map((img) => new Promise((resolve) => {
    img.addEventListener('load', resolve, { once: true });
    img.addEventListener('error', resolve, { once: true });
  }));
  return Promise.race([Promise.all(each), new Promise((resolve) => { setTimeout(resolve, PICTURES_MS); })]);
}

/** Reads a tab, so opening it waits for nothing. Null when it cannot be read: it is asked again when it is opened. */
const readTab = (id) => readApiResource(displaysPath(id), { freshMs: FRESH_MS }).catch(() => null);

/**
 * The other tabs, behind the open one: when its pictures are there, their answers one
 * after another; then, while the browser is idle and not told to save data, the
 * pictures of each one's first shelf. A tab someone reaches for goes first (`reach`).
 * @param {{ids: string[], open: string|null, rootRef: Object, coversOf: (page: Object) => string[]}} props
 *   `coversOf`: the addresses of the pictures that tab opens with
 */
export function useTabsAhead({ ids, open, rootRef, coversOf }) {
  const covers = useRef(coversOf);
  useEffect(() => { covers.current = coversOf; });
  const drawn = useRef(new Set());
  const draw = useCallback((page) => {
    if (saysSaveData()) return;
    for (const url of page ? covers.current(page) : []) {
      if (drawn.current.has(url)) continue;
      drawn.current.add(url);
      new Image().src = url;
    }
  }, []);
  const all = ids.join('|');
  const ready = Boolean(open);
  const first = useRef(open);
  useEffect(() => { if (open) first.current ??= open; }, [open]);
  useEffect(() => {
    if (!ready) return undefined;
    let live = true;
    (async () => {
      // Two frames: the shelves in sight have asked for their pictures by then.
      await new Promise((resolve) => { requestAnimationFrame(() => requestAnimationFrame(resolve)); });
      await picturesIn(rootRef.current);
      const pages = [];
      for (const id of all.split('|')) {
        if (!live) return;
        if (id && id !== first.current) pages.push(await readTab(id));
      }
      for (const page of pages) whenIdle(() => { if (live) draw(page); });
    })();
    return () => { live = false; };
  }, [all, draw, ready, rootRef]);
  return useCallback((id) => { readTab(id).then(draw); }, [draw]);
}

const nextOf = (pages) => pages.length * PAGE_SIZE;

/** An opened shelf from its first page, with the pages after it that are still known. */
function gather(id, first) {
  const pages = [first];
  while (nextOf(pages) < first.total) {
    const page = peekApiResource(displayPath(id, { skip: nextOf(pages), order: first.order }));
    if (!page || page.pending) break;
    pages.push(page);
  }
  return { seen: first, order: first.order, pages };
}

/**
 * An opened shelf. Every page is asked for in the order the first came in. When the server
 * no longer knows that order, the shelf starts again from its first page.
 */
export function useDisplayTitles(id) {
  const read = useApiResource(displayPath(id), { swr: true, freshMs: FRESH_MS, label: 'media-display', logger: householdResourceLogger });
  const { gaveUp, retry } = useAskAgain(read);
  const answer = read.data && !read.data.pending ? read.data : null;
  const [held, setHeld] = useState(() => (answer ? gather(id, answer) : null));
  if (!read.data && held) setHeld(null);
  if (answer && held?.seen !== answer) {
    // Another order while several pages are shown: the ones on the page stay until it is left.
    if (!held || held.restart || held.pages.length === 1) setHeld(gather(id, answer));
    else setHeld({ ...held, seen: answer, pages: held.order === answer.order ? [answer, ...held.pages.slice(1)] : held.pages });
  }

  const [more, setMore] = useState({ busy: false, failed: false });
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const { reload } = read;
  const next = held ? nextOf(held.pages) : 0;
  const hasMore = Boolean(held) && next < held.pages[0].total;
  const busy = useRef(false);
  const loadMore = useCallback(async () => {
    if (busy.current || !hasMore || held.restart) return;
    busy.current = true;
    setMore({ busy: true, failed: false });
    try {
      let page = null;
      for (const pause of [0, ...ASK_AGAIN_MS]) {
        if (pause) await new Promise((resolve) => { setTimeout(resolve, pause); });
        if (!alive.current) return;
        page = await readApiResource(displayPath(id, { skip: next, order: held.order }), { freshMs: 0 });
        if (!page.pending) break;
      }
      if (page.pending) throw new Error('still pending');
      setHeld((now) => (now?.order === held.order && nextOf(now.pages) === next ? { ...now, pages: [...now.pages, page] } : now));
      setMore({ busy: false, failed: false });
    } catch (error) {
      if (!alive.current) return;
      if (error?.status === 409) {
        mediaLog.displayOrderChanged({ display: id, at: next });
        setHeld((now) => now && { ...now, restart: true });
        setMore({ busy: false, failed: false });
        reload();
        return;
      }
      mediaLog.loadFailed({ surface: 'display', path: id, error: error?.message });
      setMore({ busy: false, failed: true });
    } finally {
      busy.current = false;
    }
  }, [hasMore, held, id, next, reload]);

  const waiting = read.loading || (read.data?.pending === true && !gaveUp);
  return {
    shelf: held?.pages[0] ?? null,
    titles: held?.pages.flatMap((page) => page.titles) ?? null,
    outcome: dataOutcome({ data: held, loading: waiting, error: read.error || gaveUp }),
    gone: !held && read.error?.status === 404,
    refreshFailed: Boolean(held && (gaveUp || (read.error && read.error.status !== 404))),
    retry, hasMore, more, loadMore,
  };
}
