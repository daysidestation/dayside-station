// browse/shelfFit.js
// The measures of On display's shelves. Pure. A shelf has one of three frames, the one most of its titles have by
// what the server said they are; every cover on it has that frame's box and fills it. No picture is measured. As
// many covers stand side by side as come nearest the usual height, then a little larger or smaller to fill the row.
import { artShapeOf } from './artShape.js';

/** Width for a height of 1. */
export const RATIO = Object.freeze({ tall: 2 / 3, square: 1, landscape: 16 / 9 });
/** How far a cover may grow past the usual height when there are too few for the row. */
const GROW = 1.3;

/** The one frame of a set of titles. As many of one as of another, or none said: the tall one first. */
export function frameOf(titles) {
  const said = titles.map(artShapeOf);
  const count = (frame) => said.filter((each) => each === frame).length;
  return Object.keys(RATIO).reduce((most, frame) => (count(frame) > count(most) ? frame : most));
}

/** Heights and gaps for a page this wide inside its margins: a phone's, a tablet's, a computer's. */
export function sizesFor(width) {
  if (width < 600) return { gap: 10, big: 196, usual: 150, all: 158, columns: 1, between: 0 };
  if (width < 1080) return { gap: 14, big: 250, usual: 190, all: 200, columns: 1, between: 0 };
  return { gap: 14, big: 270, usual: 200, all: 230, columns: 2, between: 48 };
}

/** The height at which this many covers fill a row. */
const heightFor = (count, ratio, { width, gap }) => (width - (count - 1) * gap) / count / ratio;
// A hundredth less, so rounding never makes a row wider than its shelf.
const trim = (height) => Math.floor(height * 100 - 1) / 100;

/** How many covers fill a row this wide, and their height: the number whose height is nearest the usual one. */
export function columnsFor(ratio, { width, gap, usual }) {
  const off = (count) => {
    const height = heightFor(count, ratio, { width, gap });
    return height > 0 ? Math.abs(Math.log(height / usual)) : Infinity;
  };
  let count = 1;
  while (off(count + 1) < off(count)) count += 1;
  return { count, height: trim(heightFor(count, ratio, { width, gap })) };
}

/**
 * A shelf's covers in one row or two, all of one size. A second row may stay short.
 * @returns {{height: number, full: boolean, rows: Array<{from: number, count: number}>}} `full`: the first row is filled
 */
export function fitShelf(ratio, total, { width, gap, usual, rows = 1 }) {
  const { count, height } = columnsFor(ratio, { width, gap, usual });
  if (total < count) {
    const filled = total ? heightFor(total, ratio, { width, gap }) : Infinity;
    const full = filled <= usual * GROW;
    return { height: full ? trim(filled) : usual * GROW, full, rows: [{ from: 0, count: total }] };
  }
  const second = rows > 1 ? Math.min(count, total - count) : 0;
  return { height, full: true, rows: [{ from: 0, count }, ...(second ? [{ from: count, count: second }] : [])] };
}

/** Every title of an opened shelf, in rows of one size. */
export function fitRows(ratio, total, { width, gap, usual }) {
  const { count, height } = columnsFor(ratio, { width, gap, usual });
  return { height, rows: Array.from({ length: Math.ceil(total / count) }, (_, i) => ({ from: i * count, count: Math.min(count, total - i * count) })) };
}

/**
 * A tab's shelves on a page this wide: the first large, the second full; then two
 * side by side and one full, in turn. One with too few titles for a full row stands
 * beside the next. Without room for two, each has its own row.
 * @param {Array<{frame: string, total: number, rows?: number}>} shelves - each shelf's frame, how many titles it has here, and in how many rows
 * @returns {Array<{size: 'big'|'full'|'half', height: number, rows: Array<{from: number, count: number}>}>}
 */
export function layShelves(shelves, width) {
  const { gap, big, usual, columns, between } = sizesFor(width);
  const place = (size, i) => {
    const { frame, total, rows } = shelves[i];
    const own = size === 'half' ? (width - between) / 2 : width;
    return { size, ...fitShelf(RATIO[frame], total, { width: own, gap, usual: size === 'big' ? big : usual, rows }) };
  };
  const placed = [];
  let turn = 'big';
  while (placed.length < shelves.length) {
    const i = placed.length;
    const size = turn === 'big' ? 'big' : 'full';
    const alone = i === shelves.length - 1 || columns === 1;
    if (!alone && (turn === 'pair' || !place(size, i).full)) {
      placed.push(place('half', i), place('half', i + 1));
      turn = 'full';
    } else {
      placed.push(place(size, i));
      turn = turn === 'big' ? 'full' : 'pair';
    }
  }
  return placed;
}
