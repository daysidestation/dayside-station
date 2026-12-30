// useHeldRows.js: rows of a search do not move under a hand. Answers come one source at a time and a
// better one may belong above what is drawn. That is allowed until somebody takes hold of the list: a
// press, a wheel, a touch scroll or an arrow key (a pointer that only crosses it takes no hold). From then
// on what is in sight stays where it is until the next search, and what comes later stands right under it.
import { useCallback, useLayoutEffect, useMemo, useRef } from 'react';

/** A press on a row that took its place less than this long before was meant for what stood there. */
export const MOVE_GUARD_MS = 400;
export const LATER_SECTION = 'More results';

const idOf = (row) => row?.id;

/**
 * `drawn` in its order, with what is new of `rows` after its first `inSight`. A drawn row stays, also when
 * its source took it back.
 */
export function holdRows(drawn, rows, inSight = drawn.length) {
  if (!drawn.length) return rows;
  const now = new Map(rows.map((row) => [idOf(row), row]));
  const known = new Set(drawn.map(idOf));
  const later = rows.filter((row) => !known.has(idOf(row))).map((row) => ({ ...row, section: LATER_SECTION }));
  // A heading is never put between rows that are drawn.
  const kept = drawn.map((row) => (now.has(idOf(row)) ? { ...now.get(idOf(row)), section: row.section } : row));
  return [...kept.slice(0, inSight), ...later, ...kept.slice(inSight)];
}

/** How many of `count` rows stand before "Show all", which is never drawn to hide one row. */
const before = (count, sight) => (count > sight + 1 ? sight : count);

/** Where each row in sight stands, from the top, with what is drawn between the rows; and how many places there are. */
function places(lists, inSight) {
  const at = new Map();
  let next = 0;
  lists.forEach((rows, i) => {
    let section;
    if (i > 0 && rows.length) next += 1; // the heading of a further list
    for (const row of i === 0 ? rows.slice(0, inSight) : rows) {
      if (i === 0 && row?.section && row.section !== section) next += 1;
      section = row?.section;
      at.set(idOf(row), next++);
    }
    if (i === 0 && rows.length > inSight) next += 1; // "Show all"
  });
  return { at, count: next };
}

/**
 * @param {object[][]} lists the lists drawn under one hand (the results, the matches found elsewhere)
 * @param {string} search what was searched, words and scope: a new one starts afresh
 * @param {{ enabled?: boolean, sight?: number }} [options] `enabled` false: a list that is not a search.
 *   `sight`: how many rows of the first list the host draws before "Show all" (Infinity: all of them)
 * @returns {{ lists: object[][], inSight: number, hold: () => void, handProps: object }} `inSight`: how many
 *   rows of the first list to draw before "Show all"; `handProps` for the element around the rows, each of
 *   which says its id in `data-held-row`; `hold` for keys that move through them from the search box
 */
export function useHeldRows(lists, search, { enabled = true, sight = Infinity } = {}) {
  const drawn = useRef({ search: null, lists: [], inSight: 0 });
  const hand = useRef(null);
  const placedAt = useRef(new Map()); // row id -> when it took the place of something else
  const searchRef = useRef(search);
  const missed = useRef(false);

  const same = enabled && drawn.current.search === search;
  const held = same && hand.current === search;
  const shown = held
    ? lists.map((rows, i) => holdRows(drawn.current.lists[i] ?? [], rows, i === 0 ? drawn.current.inSight : undefined))
    : lists;
  const total = shown[0]?.length ?? 0;
  const came = total - (drawn.current.lists[0]?.length ?? 0);
  const inSight = held && total > came ? Math.max(before(total, drawn.current.inSight + came), before(total, sight)) : before(total, sight);

  useLayoutEffect(() => {
    if (same) {
      const old = places(drawn.current.lists, drawn.current.inSight);
      for (const [id, at] of places(shown, inSight).at) {
        if (at < old.count && old.at.get(id) !== at) placedAt.current.set(id, performance.now());
      }
    } else placedAt.current.clear();
    if (drawn.current.search !== search) hand.current = null;
    searchRef.current = search;
    drawn.current = { search: enabled ? search : null, lists: shown, inSight };
  });

  const hold = useCallback(() => { hand.current = searchRef.current; }, []);
  const handProps = useMemo(() => ({
    onPointerDownCapture: (event) => {
      hold();
      const row = event.target.closest?.('[data-held-row]')?.dataset.heldRow;
      missed.current = performance.now() - (placedAt.current.get(row) ?? -Infinity) < MOVE_GUARD_MS;
    },
    onWheelCapture: hold,
    onTouchMoveCapture: hold,
    onKeyDownCapture: (event) => {
      missed.current = false;
      if (event.key?.startsWith('Arrow')) hold();
    },
    onClickCapture: (event) => {
      if (!missed.current) return;
      missed.current = false;
      event.preventDefault();
      event.stopPropagation();
    },
  }), [hold]);
  return { lists: shown, inSight, hold, handProps };
}
