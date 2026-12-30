// frontend/src/modules/Media/shell/NavProvider.jsx
// Single-route navigation: views are URL query state (?view=…), in-app
// navigation is a stack mirrored into history.state so browser Back, reload,
// and shared URLs all restore correctly. The stack itself is serialized into
// each history entry (mediaNavStack) — popstate restores the full stack, not
// a flattened single entry.
import React, { useContext, useState, useCallback, useMemo, useEffect, useLayoutEffect, useRef } from 'react';
import { DismissContext } from "@/lib/ui/dismiss/DismissStackProvider.jsx";
import { readNavFromSearch, writeNavToSearch } from "../lib/urlParams.js";
import { canonicalBrowsePath } from "../browse/browsePath.js";
import mediaLog from "../logging/mediaLog.js";

import { AREA_LABEL, NavContext } from "./navContext.js";

// Canvas owns these view names. This is the area a page belongs to when a link
// opens it: with a menu page on the trail, that page's area wins (areaOf).
const AREA_FOR_VIEW = Object.freeze({
  home: 'today',
  // One section of Today opened whole (its See all).
  'home-section': 'today',
  // On display: a tab of shelves, one shelf opened whole, and arranging them.
  displays: 'display',
  display: 'display',
  arrange: 'display',
  browse: 'catalog',
  detail: 'catalog',
  // A document open in the reader on this device.
  read: 'catalog',
  nowPlaying: 'today',
  // History (job 6): plays in sittings.
  history: 'history',
  fleet: 'devices',
  peek: 'devices',
  // House admin (RQ-HOUSE-08) and routine history (RQ-AUTO-05).
  screens: 'devices',
  routines: 'devices',
  // What is on a phone (Keep on Phone, lifecycle spec §3.2).
  'phone-keeps': 'devices',
});

const AREA_TOP = Object.freeze({
  today: { view: 'home', params: {} },
  display: { view: 'displays', params: {} },
  catalog: { view: 'browse', params: { path: '' } },
  devices: { view: 'fleet', params: {} },
  history: { view: 'history', params: {} },
});

// The menu pages' own views.
const AREA_ROOTS = Object.freeze({ home: 'today', displays: 'display', browse: 'catalog', fleet: 'devices', history: 'history' });

/** The entry to light: the last menu page on the trail, else the page's own area. */
function areaOf(stack) {
  const root = stack.findLast((entry) => AREA_ROOTS[entry.view]);
  return root ? AREA_ROOTS[root.view] : AREA_FOR_VIEW[stack.at(-1).view];
}

const VIEW_TITLES = Object.freeze({
  home: AREA_LABEL.today, displays: AREA_LABEL.display, history: AREA_LABEL.history, fleet: AREA_LABEL.devices, nowPlaying: 'Now playing',
  arrange: 'Arrange', screens: 'Rename or remove devices', routines: 'What started by itself',
});

/** A page's title, for the Back button of the page opened from it. "Back" while nobody has said it. */
function placeTitle({ view, params }) {
  if (params?.label) return params.label;
  if (view === 'browse' && !params?.path) return AREA_LABEL.catalog;
  return VIEW_TITLES[view] ?? 'Back';
}

function normalizeEntry(entry) {
  if (!entry || !AREA_FOR_VIEW[entry.view]) return { view: 'home', params: {} };
  const params = entry.params ?? {};
  return {
    view: entry.view,
    params: entry.view === 'browse' && params.path
      ? { ...params, path: canonicalBrowsePath(params.path) }
      : params,
  };
}

function normalizeStack(entries) {
  if (!Array.isArray(entries) || entries.length === 0) return [{ view: 'home', params: {} }];
  // An unrecognised URL/state cannot be rendered truthfully. Replace its
  // whole in-app model with Today rather than merely letting Canvas fall back.
  if (entries.some((entry) => !AREA_FOR_VIEW[entry?.view])) return [{ view: 'home', params: {} }];
  return entries.map(normalizeEntry);
}

function initialStack() {
  if (typeof window === 'undefined') return [{ view: 'home', params: {} }];
  const hs = window.history.state;
  if (hs && Array.isArray(hs.mediaNavStack) && hs.mediaNavStack.length > 0) {
    return normalizeStack(hs.mediaNavStack);
  }
  return [normalizeEntry(readNavFromSearch(window.location.search))];
}

function syncHistory(stack, method) {
  if (typeof window === 'undefined') return;
  const top = stack[stack.length - 1];
  const qs = writeNavToSearch(window.location.search, top.view, top.params);
  const url = window.location.pathname + (qs ? `?${qs}` : '') + window.location.hash;
  const state = { ...(window.history.state || {}), mediaNavStack: stack };
  if (method === 'push') window.history.pushState(state, '', url);
  else window.history.replaceState(state, '', url);
}

// Where a Browse page was left. It belongs to one visit, not to the page.
function withoutPlace(entry) {
  const { scrollTop, focusedId, loadedCount, ...params } = entry.params ?? {};
  return { ...entry, params };
}

/** Whether an entry is a menu page itself, as its menu entry opens it. */
function isTopOf(area, entry) {
  const top = AREA_TOP[area];
  // On display is one menu page on whichever tab it stands.
  if (entry.view === 'displays') return top.view === 'displays';
  return entry.view === top.view && JSON.stringify(withoutPlace(entry).params) === JSON.stringify(top.params);
}

function topEntryOf(area) {
  return { view: AREA_TOP[area].view, params: { ...AREA_TOP[area].params } };
}

export function NavProvider({ children }) {
  const [stack, setStack] = useState(initialStack);
  // How the page on screen was reached: 'fresh' (it starts at its top), 'back' or 'forward'. A new object each time.
  const [arrival, setArrival] = useState(() => ({ how: 'fresh' }));
  // The traversal this app asked for and is waiting on: 'back', 'area' or 'overlay', else false.
  const traversalPendingRef = useRef(false);
  const stackRef = useRef(stack);
  const closeTopRef = useRef(null);
  const closeTop = useContext(DismissContext)?.closeTop ?? null;
  useLayoutEffect(() => {
    stackRef.current = stack;
    closeTopRef.current = closeTop;
  }, [stack, closeTop]);
  const latestIntentRef = useRef(null);

  // Make sure the initial entry carries the stack so a reload restores it.
  useEffect(() => {
    syncHistory(stack, 'replace');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onPop = (e) => {
      const pending = traversalPendingRef.current;
      traversalPendingRef.current = false;
      const s = e.state?.mediaNavStack;
      let next = Array.isArray(s) && s.length > 0
        ? normalizeStack(s)
        : [normalizeEntry(readNavFromSearch(window.location.search))];
      const shown = stackRef.current;
      const forward = next.length > shown.length;
      // Browser Back takes away the top thing on the page before the page itself. The browser has already stepped back
      // one entry, so the page gets its entry again, unless what closed had an entry of its own. On a tab's first
      // entry Back leaves the page: no page can stop that.
      if (!pending && !forward) {
        const closed = closeTopRef.current?.(e);
        if (closed) {
          syncHistory(shown, closed.ownsHistoryEntry ? 'replace' : 'push');
          return;
        }
      }
      // The page under a closed surface is as it was, whatever its entry last recorded.
      if (pending === 'overlay') next = shown;
      if (pending === 'area') next = [...next.slice(0, -1), withoutPlace(next.at(-1))];
      syncHistory(next, 'replace');
      const intent = latestIntentRef.current;
      latestIntentRef.current = null;
      if (pending !== 'overlay' || intent) {
        setArrival({ how: intent || pending === 'area' ? 'fresh' : forward ? 'forward' : 'back' });
      }
      if (!intent) {
        setStack(next);
        return;
      }

      if (intent.kind === 'push') {
        const replayed = [...next, normalizeEntry({ view: intent.view, params: intent.params })];
        syncHistory(replayed, intent.opts.replaceEntry ? 'replace' : 'push');
        setStack(replayed);
        return;
      }
      if (intent.kind === 'replace') {
        const replayed = [...next.slice(0, -1), normalizeEntry({ view: intent.view, params: intent.params })];
        syncHistory(replayed, 'replace');
        setStack(replayed);
        return;
      }
      if (intent.kind === 'pop') {
        setStack(next);
        setArrival({ how: 'back' });
        if (next.length > 1) {
          traversalPendingRef.current = 'back';
          window.history.back();
        }
        else {
          const fallback = [topEntryOf(areaOf(next))];
          syncHistory(fallback, 'replace');
          setStack(fallback);
        }
        return;
      }

      if (!AREA_TOP[intent.area] || areaOf(next) === intent.area) {
        setStack(next);
        return;
      }
      const replayed = [...next, topEntryOf(intent.area)];
      syncHistory(replayed, 'push');
      setStack(replayed);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // `opts.replaceEntry` grows the in-app stack exactly like a normal push but
  // writes it over the CURRENT history entry instead of adding one. It exists
  // for a caller that already owns the current entry and is handing it off:
  // the mobile Search Mode pushes a marker entry when it opens (so browser
  // Back closes it), and a container tap inside it navigates to browse. With a
  // plain push, browse would sit ON TOP of that marker — the surface's own
  // exit path would then have to traverse back over it, which lands on the
  // marker's PRE-search nav stack and instantly un-navigates the user (they
  // tap a show and end up on Today). Replacing lets the browse route take the
  // marker's place: one entry, and Back from browse goes where it did before
  // the search started.
  const push = useCallback((view, params = {}, opts = {}) => {
    if (traversalPendingRef.current) {
      latestIntentRef.current = { kind: 'push', view, params, opts };
      return;
    }
    const replaceEntry = opts.replaceEntry === true;
    setArrival({ how: 'fresh' });
    setStack((prev) => {
      const base = opts.currentPatch
        ? [...prev.slice(0, -1), {
            ...prev.at(-1),
            params: { ...(prev.at(-1)?.params ?? {}), ...opts.currentPatch },
          }]
        : prev;
      const next = [...base, normalizeEntry({ view, params })];
      // A normal push creates a new browser entry. Persist the patched
      // current entry first so browser Back restores the exact browse
      // viewport and focus that launched the child route.
      if (opts.currentPatch && !replaceEntry) syncHistory(base, 'replace');
      syncHistory(next, replaceEntry ? 'replace' : 'push');
      mediaLog.navPushed({ view, depth: next.length, replaceEntry });
      return next;
    });
  }, []);

  const goToArea = useCallback((area) => {
    if (!AREA_TOP[area]) return;
    if (traversalPendingRef.current) {
      latestIntentRef.current = { kind: 'area', area };
      return;
    }
    setArrival({ how: 'fresh' });
    setStack((prev) => {
      if (areaOf(prev) !== area) {
        const next = [...prev, topEntryOf(area)];
        syncHistory(next, 'push');
        return next;
      }

      // Re-selection must land on an existing canonical top entry when one
      // exists. Traversing the browser entry (instead of replaceState) means
      // one Back reaches the actual prior area, with no duplicate area stop.
      const targetIndex = prev.findLastIndex((entry) => isTopOf(area, entry));
      if (targetIndex >= 0 && targetIndex < prev.length - 1) {
        if (traversalPendingRef.current) return prev;
        traversalPendingRef.current = 'area';
        window.history.go(targetIndex - (prev.length - 1));
        // Browser history is authoritative during traversal. Updating React
        // here would briefly render the destination against the old URL and
        // lets a second Back race the first traversal.
        return prev;
      }
      if (targetIndex === prev.length - 1) return prev;

      // A depth-one deep link has no in-app canonical top to traverse to.
      // Replace it in place so it does not manufacture a Back stop.
      const next = [...prev.slice(0, -1), topEntryOf(area)];
      syncHistory(next, 'replace');
      return next;
    });
  }, []);

  // pop() drives the browser history so in-app Back and browser Back are the
  // same operation; the popstate handler restores the previous stack.
  const pop = useCallback(() => {
    if (traversalPendingRef.current) {
      latestIntentRef.current = { kind: 'pop' };
      return;
    }
    if (typeof window !== 'undefined' && window.history.state?.mediaNavStack?.length > 1) {
      traversalPendingRef.current = 'back';
      window.history.back();
      return;
    }
    // No in-app history (deep-linked entry): go to the lit entry's page.
    setArrival({ how: 'fresh' });
    setStack((prev) => {
      const area = areaOf(prev);
      if (prev.length === 1 && isTopOf(area, prev[0])) return prev;
      const next = [topEntryOf(area)];
      syncHistory(next, 'replace');
      return next;
    });
  }, []);

  // `opts.keepPlace`: what changes is on the page itself, which stays where it is scrolled to.
  const replace = useCallback((view, params = {}, opts = {}) => {
    if (traversalPendingRef.current) {
      latestIntentRef.current = { kind: 'replace', view, params };
      return;
    }
    if (!opts.keepPlace) setArrival({ how: 'fresh' });
    setStack((prev) => {
      const next = [...prev.slice(0, -1), normalizeEntry({ view, params })];
      syncHistory(next, 'replace');
      return next;
    });
  }, []);

  // For a surface that pushed a history entry of its own (Search) and closes without Back: uses that entry up. The page
  // under it stays as it is.
  const leaveOverlayEntry = useCallback(() => {
    traversalPendingRef.current = 'overlay';
    window.history.back();
  }, []);

  // A page opened by its id alone learns its title from its own data, and says it here for the pages opened from it.
  const nameEntry = useCallback((label) => {
    const shown = stackRef.current;
    const top = shown.at(-1);
    if (!label || top.params.label || traversalPendingRef.current) return;
    const next = [...shown.slice(0, -1), { ...top, params: { ...top.params, label } }];
    syncHistory(next, 'replace');
    setStack(next);
  }, []);

  const current = stack[stack.length - 1];
  const area = areaOf(stack);
  const previous = stack.at(-2);
  const backDestination = previous ? placeTitle(previous) : isTopOf(area, current) ? null : AREA_LABEL[area];
  const value = useMemo(
    () => ({ view: current.view, params: current.params, depth: stack.length, area, arrival, backDestination, push, goToArea, pop, replace, nameEntry, leaveOverlayEntry }),
    [current, stack.length, area, arrival, backDestination, push, goToArea, pop, replace, nameEntry, leaveOverlayEntry]
  );

  return <NavContext.Provider value={value}>{children}</NavContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components -- useNav is co-located with its Context/Provider (standard pattern); 24 consumers, splitting out of scope for a lint pass
export function useNav() {
  const ctx = useContext(NavContext);
  if (!ctx) throw new Error('useNav must be used inside NavProvider');
  return ctx;
}

export default NavProvider;
