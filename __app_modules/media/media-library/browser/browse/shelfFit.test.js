import { describe, expect, it } from 'vitest';
import { RATIO, columnsFor, fitRows, fitShelf, frameOf, layShelves, sizesFor } from './shelfFit.js';

const said = (...shapes) => shapes.map((shape, i) => ({ id: `x:${i}`, art: { url: '/x', shape } }));
const across = (count, height, frame, gap) => count * RATIO[frame] * height + (count - 1) * gap;

describe('frameOf', () => {
  it('one frame for a whole shelf: the one most of its titles have, by the shape the server said', () => {
    expect(frameOf(said('landscape', 'tall', 'landscape'))).toBe('landscape');
    expect(frameOf(said('square', null, 'square', 'tall'))).toBe('square');
    expect(frameOf(said('vertical', 'tall', 'square'))).toBe('tall');
  });
  it('as many of one as of another, or none said: the tall one', () => {
    expect(frameOf(said('square', 'tall'))).toBe('tall');
    expect(frameOf([{ id: 'x:1', art: null }, { id: 'x:2' }])).toBe('tall');
  });
});

describe('columnsFor', () => {
  it.each([
    // The page's width inside its margins at 360, 900 and 1440.
    [328, 'big', 'tall', [2, 3]], [328, 'usual', 'tall', [3, 3]], [328, 'usual', 'square', [2, 2]], [328, 'all', 'tall', [3, 3]],
    [780, 'big', 'tall', [4, 5]], [780, 'usual', 'tall', [6, 6]], [780, 'usual', 'square', [4, 4]], [780, 'usual', 'landscape', [2, 3]],
    [1320, 'big', 'tall', [7, 7]], [1320, 'usual', 'tall', [9, 10]], [1320, 'usual', 'landscape', [3, 4]], [1320, 'all', 'tall', [8, 9]],
  ])('at %i, %s, %s: %j covers of one size fill the row, about as high as usual', (width, size, frame, [least, most]) => {
    const { gap, ...sizes } = sizesFor(width);
    const { count, height } = columnsFor(RATIO[frame], { width, gap, usual: sizes[size] });
    expect(count).toBeGreaterThanOrEqual(least);
    expect(count).toBeLessThanOrEqual(most);
    expect(Math.abs(Math.log(height / sizes[size]))).toBeLessThan(0.25);
    expect(across(count, height, frame, gap)).toBeLessThanOrEqual(width);
    expect(across(count, height, frame, gap)).toBeGreaterThan(width - 1);
  });
  it('one cover wider than the row takes the row', () => {
    const { count, height } = columnsFor(RATIO.landscape, { width: 200, gap: 10, usual: 150 });
    expect([count, Math.round(height)]).toEqual([1, 112]);
  });
});

describe('fitShelf', () => {
  const at = { width: 1320, gap: 14, usual: 200 };
  it('too few titles for the row: a little larger, not blown up, and said not to be full', () => {
    expect(fitShelf(RATIO.tall, 2, at)).toMatchObject({ height: 260, full: false, rows: [{ from: 0, count: 2 }] });
    expect(fitShelf(RATIO.tall, 0, at)).toMatchObject({ full: false, rows: [{ from: 0, count: 0 }] });
  });
  it('one title fewer than fits still fills the row', () => {
    const { count } = columnsFor(RATIO.tall, at);
    const fit = fitShelf(RATIO.tall, count - 1, at);
    expect(fit.full).toBe(true);
    expect(across(count - 1, fit.height, 'tall', at.gap)).toBeGreaterThan(at.width - 1);
  });
  it('two rows have covers of one size; the second starts where the first ends and may be short', () => {
    const { count } = columnsFor(RATIO.tall, at);
    expect(fitShelf(RATIO.tall, 40, { ...at, rows: 2 }).rows).toEqual([{ from: 0, count }, { from: count, count }]);
    expect(fitShelf(RATIO.tall, count + 2, { ...at, rows: 2 }).rows).toEqual([{ from: 0, count }, { from: count, count: 2 }]);
    expect(fitShelf(RATIO.tall, 3, { ...at, rows: 2 }).rows).toHaveLength(1);
    expect(fitShelf(RATIO.tall, 40, at).rows).toHaveLength(1);
  });
});

describe('layShelves', () => {
  const full = { frame: 'tall', total: 12 }, few = { frame: 'tall', total: 2 };
  const sizes = (shelves, width = 1320) => layShelves(shelves, width).map(({ size }) => size);
  it('on a wide page: a large one, a full one, then two side by side and one full, in turn; one left alone is full', () => {
    expect(sizes(Array(8).fill(full))).toEqual(['big', 'full', 'half', 'half', 'full', 'half', 'half', 'full']);
    expect(sizes(Array(6).fill(full)).at(-1)).toBe('full');
  });
  it('one with too few titles for a row stands beside the next', () => {
    expect(sizes([few, full, full, full, full])).toEqual(['half', 'half', 'full', 'half', 'half']);
    expect(sizes([full, few, full, full])).toEqual(['big', 'half', 'half', 'full']);
    expect(sizes([full, few])).toEqual(['big', 'full']);
  });
  it('narrower, each has its own row', () => {
    for (const width of [328, 780]) expect(sizes([few, full, full], width)).toEqual(['big', 'full', 'full']);
  });
});

describe('fitRows (a shelf opened)', () => {
  it('every cover has one size, also in a last row that is not full', () => {
    for (const width of [328, 780, 1320]) {
      const { gap, all: usual } = sizesFor(width);
      const { count, height } = columnsFor(RATIO.tall, { width, gap, usual });
      const fit = fitRows(RATIO.tall, 61, { width, gap, usual });
      expect(fit.height).toBe(height);
      expect(fit.rows.reduce((sum, row) => sum + row.count, 0)).toBe(61);
      expect(fit.rows.slice(0, -1).every((row, i) => row.count === count && row.from === i * count)).toBe(true);
    }
    expect(fitRows(RATIO.tall, 0, { width: 780, gap: 14, usual: 200 }).rows).toEqual([]);
  });
});
