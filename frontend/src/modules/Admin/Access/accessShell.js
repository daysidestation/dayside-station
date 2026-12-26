import { createContext, useContext, useEffect, useState } from 'react';

export const Shell = createContext({ model: null, reloadModel() {}, nameOf: () => null });
/** What the frame around every Access page knows: the summary it read, and the names of people, screens, services and places. */
export const useAccessShell = () => useContext(Shell);
/** The display name of a person, screen or service, or null when there is none and the id is what there is to show. */
export const useNameOf = () => useContext(Shell).nameOf;

// Two panes need about this much window: the Admin sidebar, a tree and a page beside it.
const WIDE = '(min-width: 1280px)';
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
