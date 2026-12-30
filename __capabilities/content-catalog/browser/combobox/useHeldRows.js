// useHeldRows.js: rows of a search do not move under a hand. Answers come one source at a time and a
// better one may belong above what is drawn. That is allowed only while nobody has touched the list;
// from the first touch, pointer or key on it, what is drawn stays where it is until the next search and
// what comes later goes below. A tap aimed at a row that moved less than 600 ms before does nothing.
import { useCallback, useLayoutEffect, useMemo, useRef } from 'react';

export const MOVE_GUARD_MS = 600;
export const LATER_SECTION = 'More results';

const idOf = (row) => row?.id;

/** `drawn` in its order, with what is new of `rows` below it. A drawn row stays, also when its source took it back. */
export function holdRows(drawn, rows) {
  if (!drawn.length) return rows;
  const now = new Map(rows.map((row) => [idOf(row), row]));
  const kept = new Set(drawn.map(idOf));
  const later = rows.filter((row) => !kept.has(idOf(row)));
  return [
    // A heading is never put between rows that are drawn.
    ...drawn.map((row) => (now.has(idOf(row)) ? { ...now.get(idOf(row)), section: row.section } : row)),
    ...later.map((row) => (row.section ? { ...row, section: LATER_SECTION } : row)),
  ];
}

/** Where each row stands, counting the headings between them. */
function places(rows) {
  let at = 0;
  let section;
  return new Map(rows.map((row) => {
    if (row?.section && row.section !== section) at += 1;
    section = row?.section;
    return [idOf(row), at++];
  }));
}

/**
 * @param {object[][]} lists the lists drawn under one hand (the results, the matches found elsewhere)
 * @param {string} search what was searched, words and scope: a new one starts afresh
 * @param {boolean} [enabled] false: a list that is not a search
 * @returns {{ lists: object[][], hold: () => void, handProps: object }} `handProps` for the element around the
 *   rows; `hold` for keys that move through them from the search box
 */
export function useHeldRows(lists, search, enabled = true) {
  const drawn = useRef({ search: null, lists: [] });
  const hand = useRef(null);
  const movedAt = useRef(-Infinity);
  const searchRef = useRef(search);
  const missed = useRef(false);

  const same = enabled && drawn.current.search === search;
  const shown = same && hand.current === search
    ? lists.map((rows, i) => holdRows(drawn.current.lists[i] ?? [], rows))
    : lists;

  useLayoutEffect(() => {
    if (same && shown.some((rows, i) => {
      const before = drawn.current.lists[i] ?? [];
      if (before === rows || !before.length) return false;
      const now = places(rows);
      return [...places(before)].some(([id, at]) => now.has(id) && now.get(id) !== at);
    })) movedAt.current = performance.now();
    if (drawn.current.search !== search) hand.current = null;
    searchRef.current = search;
    drawn.current = { search: enabled ? search : null, lists: shown };
  });

  const hold = useCallback(() => { hand.current = searchRef.current; }, []);
  const handProps = useMemo(() => ({
    onPointerOverCapture: hold,
    onPointerDownCapture: () => { hold(); missed.current = performance.now() - movedAt.current < MOVE_GUARD_MS; },
    onWheelCapture: hold,
    onKeyDownCapture: hold,
    onFocusCapture: hold,
    onClickCapture: (event) => {
      if (!missed.current) return;
      missed.current = false;
      event.preventDefault();
      event.stopPropagation();
    },
  }), [hold]);
  return { lists: shown, hold, handProps };
}
