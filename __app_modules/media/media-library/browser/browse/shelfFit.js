// browse/shelfFit.js
// The measures of On display's shelves. Pure. A cover stands in one of three
// frames, chosen by what the server said the title is: no picture is measured and
// none is cut. All covers of a shelf have one height: as many covers as come
// nearest the usual height, then the height that makes them fill the row.
import { artShapeOf } from './artShape.js';

/** Width for a height of 1. */
export const RATIO = Object.freeze({ tall: 2 / 3, square: 1, landscape: 16 / 9 });
/** How far a cover may grow past the usual height when there are too few for the row. */
const GROW = 1.3;
/** An opened shelf takes one more cover into a row until they would be lower than this part of the usual height. */
const LEAST = 0.86;

/** The frame of each title. One with no shape takes the frame most titles on its shelf have, else the tall one. */
export function framesOf(titles) {
  const said = titles.map(artShapeOf);
  const count = (frame) => said.filter((each) => each === frame).length;
  const common = Object.keys(RATIO).reduce((most, frame) => (count(frame) > count(most) ? frame : most), 'tall');
  return said.map((frame) => frame ?? common);
}

/** Heights and gaps for a page this wide inside its margins: a phone's, a tablet's, a computer's. */
export function sizesFor(width) {
  if (width < 600) return { gap: 10, big: 196, usual: 150, all: 158, columns: 1, between: 0 };
  if (width < 1080) return { gap: 14, big: 250, usual: 190, all: 200, columns: 1, between: 0 };
  return { gap: 14, big: 270, usual: 200, all: 230, columns: 2, between: 48 };
}

// A hundredth less, so rounding never makes a row wider than its shelf.
const trim = (height) => Math.floor(height * 100 - 1) / 100;

/**
 * One row of covers.
 * @param {number[]} ratios - every title's `RATIO`, in order
 * @returns {{count: number, height: number, full: boolean}} `full`: they fill the row
 */
export function fitRow(ratios, { width, gap, usual }) {
  let best = { count: 0, height: usual };
  let sum = 0;
  const off = (height) => Math.abs(Math.log(height / usual));
  for (const [i, ratio] of ratios.entries()) {
    sum += ratio;
    const height = (width - i * gap) / sum;
    if (i > 0 && !(height > 0 && off(height) < off(best.height))) break;
    best = { count: i + 1, height };
  }
  const full = best.count > 0 && best.height <= usual * GROW;
  return { count: best.count, height: full ? trim(best.height) : usual * GROW, full };
}

/**
 * The rows of one shelf, one or two. The second is no higher than the first: one that is
 * not full stays short, and does not grow to fill the page.
 */
export function fitShelf(ratios, { width, gap, usual, rows = 1 }) {
  const { count, height } = fitRow(ratios, { width, gap, usual });
  const first = { from: 0, count, height };
  if (rows < 2 || count >= ratios.length) return [first];
  const second = fitRow(ratios.slice(count), { width, gap, usual });
  return [first, { from: count, count: second.count, height: Math.min(second.height, height) }];
}

/** Every title of an opened shelf in rows, each full but the last. */
export function fitRows(ratios, { width, gap, usual }) {
  const rows = [];
  for (let from = 0; from < ratios.length;) {
    let count = 0;
    let sum = 0;
    let height = usual;
    while (from + count < ratios.length) {
      const next = (width - count * gap) / (sum + ratios[from + count]);
      if (count && next < usual * LEAST) break;
      sum += ratios[from + count];
      height = next;
      count += 1;
    }
    const last = from + count === ratios.length;
    rows.push({ from, count, height: last && height > usual ? usual : trim(height) });
    from += count;
  }
  return rows;
}

/**
 * A tab's shelves on a page this wide: the first large, the second full; then two
 * side by side and one full, in turn. One with too few titles for a full row stands
 * beside the next. Without room for two, each has its own row.
 * @param {number[][]} shelves - the ratios of each shelf's titles
 * @param {number[]} [rows] - how many rows each has, 1 or 2
 * @returns {Array<{size: 'big'|'full'|'half', width: number, rows: Array<{from: number, count: number, height: number}>}>}
 */
export function layShelves(shelves, width, rows = []) {
  const { gap, big, usual, columns, between } = sizesFor(width);
  const place = (size, i) => {
    const own = size === 'half' ? (width - between) / 2 : width;
    return { size, width: own, rows: fitShelf(shelves[i], { width: own, gap, usual: size === 'big' ? big : usual, rows: rows[i] }) };
  };
  const placed = [];
  let turn = 'big';
  while (placed.length < shelves.length) {
    const i = placed.length;
    const alone = i === shelves.length - 1 || columns === 1;
    const short = !fitRow(shelves[i], { width, gap, usual: turn === 'big' ? big : usual }).full;
    if (!alone && (turn === 'pair' || short)) {
      placed.push(place('half', i), place('half', i + 1));
      turn = 'full';
    } else {
      placed.push(place(turn === 'big' ? 'big' : 'full', i));
      turn = turn === 'big' ? 'full' : 'pair';
    }
  }
  return placed;
}
