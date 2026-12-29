import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useUnsavedGuard } from '../shared/useUnsavedGuard.js';
import { sendAccess } from './accessLock.js';

/**
 * `summary` is the frame's read of the model: `useAccessModel` shares it.
 * `saved()` is called once by whoever saved something: the summary is read again, and `saves` counts it for the parts that follow.
 * `lock` says why this sign-in may change nothing any more, or null. Every change is sent with `write`, which goes by it, and
 * `fresh` is the policy that last opened it again (accessLock.js).
 */
export const Shell = createContext({ model: null, reloadModel() {}, nameOf: () => null, summary: null, saves: 0, saved() {},
  lock: null, openings: 0, write: sendAccess, refused() {}, leave() {}, moved() {}, retry() {}, typed: { current: new Set() }, fresh: null });
/** What the frame around every Access page knows: the summary it read, and the names of people, screens, services and places. */
export const useAccessShell = () => useContext(Shell);
export const RoleChanges = createContext(null);
export const MapVisits = createContext(null);

export function useRoleGuard(dirty) {
  const changes = useContext(RoleChanges);
  const location = useLocation();
  useUnsavedGuard(Boolean(changes && dirty), { label: 'access-role', onDiscard: () => { if (changes) changes.current = null; } });
  useLayoutEffect(() => {
    if (!changes || !dirty) return undefined;
    changes.current = location;
    return () => { changes.current = null; };
  }, [changes, dirty, location.key]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** Told by every editor: true while it holds something entered and not yet saved, which a page must not lose when the sign-in ends. */
export function useTyped(holds) {
  const { typed } = useContext(Shell);
  const own = useRef({});
  useLayoutEffect(() => {
    if (!holds) return undefined;
    const all = typed.current, me = own.current;
    all.add(me);
    return () => { all.delete(me); };
  }, [holds, typed]);
}
// A disclosure may be unmounted during a policy check. Its parent keeps
// the denied read through that check, including nested warnings and history.
export const DisclosureRefusal = createContext(null);

/** A read that is answered 401 or 403 closes every editor under Access, not only the one that asked. */
export function useRefusedRead(error, policy = null) {
  const { refused } = useContext(Shell);
  const onRefusal = useContext(DisclosureRefusal);
  useEffect(() => {
    if (!error?.status) return;
    if (error.status === 403) onRefusal?.(error);
    void refused(error.status, policy);
  }, [error]); // eslint-disable-line react-hooks/exhaustive-deps
}
/** Runs `then` once whenever Retry has opened Access again: what was refused and is still wanted is read, what was said of it is taken away. */
export function useReopened(then) {
  const { openings } = useContext(Shell);
  const seen = useRef(openings);
  useEffect(() => {
    if (seen.current === openings) return;
    seen.current = openings;
    then();
  }, [openings]); // eslint-disable-line react-hooks/exhaustive-deps
}
/** The display name of a person, screen or service, or null when there is none and the id is what there is to show. */
export const useNameOf = () => useContext(Shell).nameOf;

// Two panes need about this much window: the Admin sidebar, a tree and a page beside it.
const WIDE = '(min-width:1280px)';
/** Whether the window has room for a tree with the page of what is chosen beside it. */
export function useWide() {
  const query = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(WIDE) : null;
  const [wide, setWide] = useState(Boolean(query?.matches));
  useEffect(() => {
    if (!query) return undefined;
    const changed = () => setWide(query.matches);
    changed();
    query.addEventListener?.('change', changed);
    return () => query.removeEventListener?.('change', changed);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return wide;
}

/** A value once it has stopped changing for a moment: what a tree is asked for while somebody types. */
export function useSettled(value, ms = 250) {
  const [settled, setSettled] = useState(value);
  useEffect(() => { const timer = setTimeout(() => setSettled(value), ms); return () => clearTimeout(timer); }, [value, ms]);
  return settled;
}

/** Under this width a page of Access gives a warning lines of its own and not a row of a table. */
const NARROW = 760;
/**
 * True when the Access page around `ref` is narrow: the page itself is measured, as the styles do, because a
 * window with the menu beside the page has less room than its width says. Unmeasured counts as wide.
 */
export function useNarrowPage(ref) {
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const page = ref.current?.closest('.access') ?? ref.current;
    if (!page) return undefined;
    const measure = () => { const { width } = page.getBoundingClientRect(); setNarrow(width > 0 && width <= NARROW); };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const watch = new ResizeObserver(measure);
    watch.observe(page);
    return () => watch.disconnect();
  }, [ref]);
  return narrow;
}

/** What the header of an entity page is told by the page's Warnings part: how many there are, or null. */
export const WarningsTold = createContext(() => {});
