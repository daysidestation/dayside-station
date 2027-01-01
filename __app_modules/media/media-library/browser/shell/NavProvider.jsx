// frontend/src/modules/Media/shell/NavProvider.jsx
// Navigation: every page has an address of its own (lib/routes.js), and the trail
// to it is a stack kept in history.state (mediaNavStack), so Back and a reload
// restore the whole trail. The address decides: a remembered stack for another
// page is dropped.
import React, { useContext, useState, useCallback, useMemo, useEffect, useLayoutEffect, useRef } from 'react';
import { DismissContext } from "@/lib/ui/dismiss/DismissStackProvider.jsx";
import { fromUrl, savedParamsRemoved, toUrl } from "../lib/routes.js";
import { canonicalBrowsePath } from "../browse/browsePath.js";
import mediaLog from "../logging/mediaLog.js";

import { AREA_LABEL, NavContext } from "./navContext.js";

// Canvas owns these view names. This is the area a page belongs to when a link
// opens it: with a menu page on the trail, that page's area wins (areaOf).
const AREA_FOR_VIEW = Object.freeze({
  today: 'today',
  // One section of Today opened whole (its See all).
  'today-section': 'today',
  // On display: a tab of shelves, one shelf opened whole, and arranging them.
  displays: 'display',
  display: 'display',
  arrange: 'display',
  catalog: 'catalog',
  favourites: 'catalog',
  item: 'catalog',
  // A document open in the reader on this device.
  read: 'catalog',
  // One picture, large, on this device.
  picture: 'catalog',
  // History (job 6): plays in sittings.
  history: 'history',
  devices: 'devices',
  // What is playing here, and one device's remote.
  'now-playing': 'devices',
  device: 'devices',
  // House admin (RQ-HOUSE-08) and routine history (RQ-AUTO-05).
  'house-devices': 'devices',
  'started-by-itself': 'devices',
  // What is on a phone (Keep on Phone, lifecycle spec §3.2).
  kept: 'devices',
  // An address that leads nowhere: Catalog is where to look for it.
  'not-found': 'catalog',
});

const AREA_TOP = Object.freeze({
  today: { view: 'today', params: {} },
  display: { view: 'displays', params: {} },
  catalog: { view: 'catalog', params: {} },
  devices: { view: 'devices', params: {} },
  history: { view: 'history', params: {} },
});

// The menu pages' own views.
const AREA_ROOTS = Object.freeze({ today: 'today', displays: 'display', catalog: 'catalog', devices: 'devices', history: 'history' });

/** The entry to light: the last menu page on the trail, else the page's own area. */
function areaOf(stack) {
  const root = stack.findLast((entry) => AREA_ROOTS[entry.view]);
  return root ? AREA_ROOTS[root.view] : AREA_FOR_VIEW[stack.at(-1).view];
}

const VIEW_TITLES = Object.freeze({
  today: AREA_LABEL.today, displays: AREA_LABEL.display, history: AREA_LABEL.history, devices: AREA_LABEL.devices, 'now-playing': 'Now playing',
  arrange: 'Arrange', 'house-devices': 'Rename or remove devices', 'started-by-itself': 'What started by itself',
  'not-found': 'Not in the Library',
});

/** A page's title, for the window and the Back button of the page opened from it. Null while nobody has said it. */
function placeTitle({ view, params }) {
  if (params?.label) return params.label;
  if (params?.shelfTitle) return params.shelfTitle;
  if (view === 'catalog' && !params?.path && !params?.shelf) return AREA_LABEL.catalog;
  return VIEW_TITLES[view] ?? null;
}

const isPage = (entry) => Object.hasOwn(AREA_FOR_VIEW, entry?.view ?? '');

function normalizeEntry({ view, params }) {
  if (view !== 'catalog') return { view, params: params ?? {} };
  const { path, ...rest } = params ?? {};
  return { view, params: path ? { ...rest, path: canonicalBrowsePath(path) } : rest };
}

/** The address a trail stands at: its last page that has one. Null when none has. */
function addressOf(stack) {
  return stack.map(toUrl).findLast(Boolean) ?? null;
}

/** Whether a remembered trail is one to the page in the address bar. */
function leadsHere(stack, here) {
  const address = addressOf(stack);
  if (address) return address === toUrl(here);
  const top = stack.at(-1);
  return top.view === here.view && Object.entries(here.params).every(([key, value]) => top.params[key] === value);
}

/** The trail to the page in the address bar: the remembered one when it leads there, else that page alone. */
function stackHere(state) {
  if (typeof window === 'undefined') return [topEntryOf('today')];
  const here = normalizeEntry(fromUrl(window.location).entry);
  const kept = state?.mediaNavStack;
  if (Array.isArray(kept) && kept.length > 0 && kept.every(isPage)) {
    const stack = kept.map(normalizeEntry);
    if (leadsHere(stack, here)) return stack;
  }
  return [here];
}

function syncHistory(stack, method) {
  if (typeof window === 'undefined') return;
  const { search, hash } = window.location;
  const address = addressOf(stack);
  // What is not the page's own (a command, a caller's mark) stays in the address.
  const rest = address ? savedParamsRemoved(search) : search;
  const url = (address ?? window.location.pathname) + (address?.includes('?') ? rest.replace('?', '&') : rest) + hash;
  const state = { ...(window.history.state || {}), mediaNavStack: stack };
  if (method === 'push') window.history.pushState(state, '', url);
  else window.history.replaceState(state, '', url);
}

// Where a Browse page was left. It belongs to one visit, not to the page.
function withoutPlace(entry) {
  const { scrollTop, focusedId, focusedAt, loadedCount, ...params } = entry.params ?? {};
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
  const [stack, setStack] = useState(() => stackHere(window.history.state));
  // How the page on screen was reached: 'fresh' (it starts at its top), 'back' or 'forward'. A new object each time.
  const [arrival, setArrival] = useState(() => ({ how: 'fresh' }));
  const arrivalRef = useRef(arrival);
  arrivalRef.current = arrival;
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

  // The first entry carries the trail, so a reload restores it, and shows the page's own address in place of a saved one.
  useEffect(() => {
    syncHistory(stack, 'replace');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onPop = (e) => {
      const pending = traversalPendingRef.current;
      traversalPendingRef.current = false;
      let next = stackHere(e.state);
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
        ? [...prev.slice(0, -1), normalizeEntry({
            view: prev.at(-1).view,
            params: { ...prev.at(-1).params, ...opts.currentPatch },
          })]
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
  const nameEntry = useCallback((label, shelf = null) => {
    const shown = stackRef.current;
    const top = shown.at(-1);
    if (top.params.label || traversalPendingRef.current) return;
    // A shelf title learned from a panel can be withdrawn. Keep it separate
    // from a label supplied independently by the page that opened the shelf.
    if (shelf ? top.params.shelf !== shelf || (top.params.shelfTitle ?? null) === label : !label) return;
    const params = { ...top.params, ...(shelf ? { shelfTitle: label } : { label }) };
    const next = [...shown.slice(0, -1), { ...top, params }];
    syncHistory(next, 'replace');
    setStack(next);
  }, []);

  // The shown page found that its item is not there. The entry keeps the name it was opened by.
  const [missingAt, setMissingAt] = useState(null);
  const showMissing = useCallback((missing) => setMissingAt(missing ? arrivalRef.current : null), []);

  const current = stack[stack.length - 1];
  const area = areaOf(stack);
  const previous = stack.at(-2);
  const backDestination = previous ? placeTitle(previous) ?? 'Back' : isTopOf(area, current) ? null : AREA_LABEL[area];
  const pageName = missingAt === arrival ? VIEW_TITLES['not-found'] : placeTitle(current);
  const value = useMemo(
    () => ({ view: current.view, params: current.params, depth: stack.length, area, arrival, pageName, backDestination, push, goToArea, pop, replace, nameEntry, showMissing, leaveOverlayEntry }),
    [current, stack.length, area, arrival, pageName, backDestination, push, goToArea, pop, replace, nameEntry, showMissing, leaveOverlayEntry]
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
