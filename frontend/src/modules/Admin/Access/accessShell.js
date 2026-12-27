import { createContext, useContext, useEffect, useLayoutEffect, useState } from 'react';

/**
 * `summary` is the frame's read of the model: `useAccessModel` shares it.
 * `saved()` is called once by whoever saved something: the summary is read again, and `saves` counts it for the parts that follow.
 * `leave()` is called once the ownership was handed over: `left` is true from then on, and this sign-in reads and changes nothing more.
 */
export const Shell = createContext({ model: null, reloadModel() {}, nameOf: () => null, summary: null, saves: 0, saved() {}, left: false, leave() {} });
/** What the frame around every Access page knows: the summary it read, and the names of people, screens, services and places. */
export const useAccessShell = () => useContext(Shell);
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
