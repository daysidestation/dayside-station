import { describe, expect, it } from 'vitest';
import { RATIO, fitRow, fitRows, framesOf, layShelves, sizesFor } from './shelfFit.js';

const said = (...shapes) => shapes.map((shape, i) => ({ id: `x:${i}`, art: { url: '/x', shape } }));
const row = (count, ...frames) => Array.from({ length: count }, (_, i) => RATIO[frames[i % frames.length]]);
const widthOf = (ratios, { count, height }, gap) => ratios.slice(0, count).reduce((sum, ratio) => sum + ratio * height, (count - 1) * gap);

describe('framesOf', () => {
  it('one of three frames, by the shape the server said; a vertical one stands in the tall frame', () => {
    expect(framesOf(said('tall', 'vertical', 'square', 'landscape'))).toEqual(['tall', 'tall', 'square', 'landscape']);
  });
  it('a title with no shape takes the one most titles on its shelf have, else the tall one', () => {
    expect(framesOf(said('square', null, 'square', 'tall'))).toEqual(['square', 'square', 'square', 'tall']);
    expect(framesOf([{ id: 'x:1', art: null }, { id: 'x:2' }])).toEqual(['tall', 'tall']);
  });
});

describe('fitRow', () => {
  it.each([
    // The page's width inside its margins at 360, 900 and 1440.
    [328, 'big', ['tall'], [2, 3], [159, 239]], [328, 'usual', ['tall'], [3, 3], [150, 160]], [328, 'usual', ['square'], [2, 2], [154, 159]],
    [780, 'big', ['tall', 'square'], [3, 5], [217, 277]], [780, 'usual', ['tall'], [6, 6], [170, 186]], [780, 'usual', ['square'], [4, 4], [177, 186]],
    [1320, 'big', ['tall', 'square'], [5, 7], [249, 268]], [1320, 'usual', ['tall'], [8, 10], [178, 223]], [636, 'usual', ['landscape', 'tall'], [2, 4], [180, 255]],
  ])('at %i, %s, %j: a full row of %j covers, %j high', (width, size, frames, [least, most], [low, high]) => {
    const { gap, ...sizes } = sizesFor(width === 636 ? 1320 : width);
    const ratios = row(12, ...frames);
    const fit = fitRow(ratios, { width, gap, usual: sizes[size] });
    expect(fit.count).toBeGreaterThanOrEqual(least);
    expect(fit.count).toBeLessThanOrEqual(most);
    expect(fit.height).toBeGreaterThanOrEqual(low);
    expect(fit.height).toBeLessThanOrEqual(high);
    expect(fit.full).toBe(true);
    expect(widthOf(ratios, fit, gap)).toBeLessThanOrEqual(width);
    expect(widthOf(ratios, fit, gap)).toBeGreaterThan(width - 1);
  });

  it('too few titles for the row: not blown up, and said not to be full', () => {
    const fit = fitRow(row(2, 'tall'), { width: 1320, gap: 14, usual: 200 });
    expect(fit).toEqual({ count: 2, height: 260, full: false });
  });

  it('nothing to stand there, and a cover wider than the row', () => {
    expect(fitRow([], { width: 328, gap: 10, usual: 150 }).count).toBe(0);
    const wide = fitRow(row(1, 'landscape'), { width: 200, gap: 10, usual: 150 });
    expect([wide.count, Math.round(wide.height)]).toEqual([1, 112]);
  });
});

describe('layShelves', () => {
  const full = row(12, 'tall'), few = row(2, 'tall');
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
  it('two rows: the second starts where the first ends, and is never higher', () => {
    const [one, two, short, none] = [row(24, 'tall'), row(24, 'tall'), row(6, 'tall'), row(3, 'tall')].map((ratios) => layShelves([ratios], 780, [2])[0].rows);
    expect(one).toEqual(two);
    expect(one.map(({ from, count }) => [from, count])).toEqual([[0, one[0].count], [one[0].count, one[0].count]]);
    expect(short[1].count).toBe(6 - short[0].count);
    expect(short[1].height).toBeLessThanOrEqual(short[0].height);
    expect(none).toHaveLength(1);
    expect(layShelves([row(24, 'tall')], 780)[0].rows).toHaveLength(1);
  });
  it('narrower, each has its own row', () => {
    for (const width of [328, 780]) expect(sizes([few, full, full], width)).toEqual(['big', 'full', 'full']);
  });
});

describe('fitRows (a shelf opened)', () => {
  it('every row is full but the last, which has the usual height', () => {
    for (const width of [328, 780, 1320]) {
      const { gap, all: usual } = sizesFor(width);
      const ratios = row(61, 'tall', 'tall', 'square');
      const rows = fitRows(ratios, { width, gap, usual });
      expect(rows.reduce((sum, { count }) => sum + count, 0)).toBe(61);
      let from = 0;
      for (const each of rows.slice(0, -1)) {
        expect(each.from).toBe(from);
        expect(widthOf(ratios.slice(from), each, gap)).toBeGreaterThan(width - 1);
        expect(widthOf(ratios.slice(from), each, gap)).toBeLessThanOrEqual(width);
        from += each.count;
      }
      expect(rows.at(-1).height).toBeLessThanOrEqual(usual);
    }
  });
});
