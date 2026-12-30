// browse/LongRows.jsx
// The rows of a page that may be thousands long, all of one height. Those near the window are
// drawn in full (their controls, their menu, their picture); the others keep their place and
// their name. So a long shelf scrolls as a short one does, and its scroll bar, its letters and
// the browser's own search hold.
import React, { useEffect, useMemo, useState } from 'react';
import { findScrollHost, firstThat, useScrollLook } from './scrollRows.js';

// A page this long is drawn whole.
const ALL_AWAKE = 150;
// How many windows' height is kept drawn on each side, and the steps the range moves in.
const MARGIN = 1.5;
const STEP = 8;
const idOf = (row) => String(row.id ?? row.itemId);

/**
 * @param {Object} props
 * @param {Object[]} props.rows
 * @param {string} props.place  which page this is; another one starts afresh
 * @param {(row: Object, at: number) => React.ReactNode} props.draw  a row in full, with `data-row-at={at}`
 * @param {(row: Object, at: number) => React.ReactNode} props.rest  a row far from the window, as tall
 * @param {(row: Object) => React.ReactNode} props.before  what stands before a row; null for nothing
 * @param {number} [props.unread]  how many rows stand above the first, not read yet
 * @param {(at: number, near: boolean) => React.ReactNode} [props.drawUnread]  the place of one of them; `near`: near the window
 * @param {string|null} [props.openAt]  the row the page opens at: it stays drawn
 * @param {Object} props.rootRef  the page
 */
export function LongRows({ rows, place, draw, rest, before, openAt = null, rootRef, unread = 0, drawUnread }) {
  const long = unread + rows.length > ALL_AWAKE;
  const opening = useMemo(() => {
    const at = unread + Math.max(0, openAt ? rows.findIndex((row) => idOf(row) === String(openAt)) : 0);
    return { place, from: at - ALL_AWAKE / 2, to: at + ALL_AWAKE / 2, held: null };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [place, openAt]);
  const [range, setRange] = useState(opening);
  const now = range.place === place ? range : opening;

  const look = (host) => {
    const nodes = rootRef.current?.querySelectorAll('[data-row-at]') ?? [];
    if (!nodes.length) return;
    const box = host.getBoundingClientRect();
    const margin = box.height * MARGIN;
    const from = Math.floor(firstThat(nodes, (row) => row.bottom >= box.top - margin) / STEP) * STEP;
    const to = Math.ceil(firstThat(nodes, (row) => row.top > box.bottom + margin) / STEP) * STEP;
    // The row that has focus keeps it, however far the page is scrolled.
    const held = document.activeElement?.closest('[data-row-at]')?.dataset.lookId ?? null;
    setRange((was) => (was.place === place && was.from === from && was.to === to && was.held === held ? was : { place, from, to, held }));
  };
  useScrollLook(rootRef, look, long);
  // The page's own element is known once everything in it has been placed.
  useEffect(() => {
    const host = long ? findScrollHost(rootRef.current) : null;
    if (host) look(host);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [long, place, unread + rows.length]);

  // While only the range moves, a row drawn already is the same element: React leaves it alone.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const drawn = useMemo(() => new Map(), [draw, rest, before, rows]);
  const near = (at) => at >= now.from && at < now.to;
  const above = unread ? Array.from({ length: unread }, (_, at) => drawUnread(at, near(at))) : null;
  const read = rows.map((row, index) => {
    const id = idOf(row);
    const at = unread + index;
    const awake = !long || near(at) || id === now.held || id === String(openAt);
    const key = `${awake} ${id}`;
    if (!drawn.has(key)) {
      const head = before(row);
      const line = awake ? draw(row, at) : rest(row, at);
      drawn.set(key, <React.Fragment key={id}>{head}{line}</React.Fragment>);
    }
    return drawn.get(key);
  });
  // One shape with rows above and without: the rows read stay the same elements when the last above them comes.
  return <>{above}{read}</>;
}

export default LongRows;
