import { columnsFor, groupPages, groupOf, aspectOf, drawnSizes, nearbyPages } from './pageLayout.js';

const pages = (n, wide = []) => Array.from({ length: n }, (_, i) =>
  ({ index: i + 1, width: wide.includes(i + 1) ? 4269 : 3200, height: wide.includes(i + 1) ? 3200 : 4810 }));

describe('pageLayout', () => {
  test('a wide screen takes two pages, a tall one takes one', () => {
    expect(columnsFor({ width: 1920, height: 1080 })).toBe(2);
    expect(columnsFor({ width: 1080, height: 1920 })).toBe(1);
    expect(columnsFor({ width: 390, height: 844 })).toBe(1);
    expect(columnsFor({ width: 0, height: 0 })).toBe(1);
  });

  test('one column: every page stands alone', () => {
    expect(groupPages(pages(3), 1)).toEqual([[1], [2], [3]]);
  });

  test('two columns: the cover stands alone, then pairs', () => {
    expect(groupPages(pages(6), 2)).toEqual([[1], [2, 3], [4, 5], [6]]);
  });

  test('a page that is already a spread stands alone and pairing starts again after it', () => {
    expect(groupPages(pages(6, [4]), 2)).toEqual([[1], [2, 3], [4], [5, 6]]);
  });

  test('a range that does not start at the cover pairs from its first page', () => {
    expect(groupPages(pages(8).slice(4), 2)).toEqual([[5, 6], [7, 8]]);
  });

  test('pages with no known size are treated as upright', () => {
    expect(groupPages([{ index: 2 }, { index: 3 }], 2)).toEqual([[2, 3]]);
  });

  test('groupOf finds the group that holds a page', () => {
    expect(groupOf([[1], [2, 3]], 3)).toBe(1);
    expect(groupOf([[1], [2, 3]], 9)).toBe(-1);
  });
});

describe('drawnSizes', () => {
  const box = { width: 1920, height: 1080 };
  it('fits a pair to the height of a wide box, side by side', () => {
    expect(drawnSizes([0.5, 0.5], box, 'page')).toEqual([{ width: 540, height: 1080 }, { width: 540, height: 1080 }]);
  });
  it('fits one page to the width of a narrow box', () => {
    expect(drawnSizes([0.5], { width: 400, height: 1000 }, 'page')).toEqual([{ width: 400, height: 800 }]);
  });
  it('fills the width and runs past the foot for fit width', () => {
    expect(drawnSizes([0.5], box, 'width')).toEqual([{ width: 1920, height: 3840 }]);
  });
  it('is null until the box has a size', () => { expect(drawnSizes([0.5], { width: 0, height: 0 }, 'page')).toBeNull(); });
  it('takes the usual page shape when a page does not give one', () => {
    expect(aspectOf({ width: 3200, height: 6400 })).toBe(0.5);
    expect(aspectOf({})).toBe(0.7);
  });
});

describe('nearbyPages', () => {
  const pages = count => Array.from({ length: count }, (_, i) => ({ index: i + 1, thumbnail: `/api/v1/t/${i + 1}` }));
  const around = (count, open) => nearbyPages(pages(count), open).map(row => row.page);
  it('keeps two pages before the open one and never runs past either end', () => {
    expect(around(128, 98)).toEqual([96, 97, 98, 99, 100, 101, 102, 103]);
    expect(around(128, 1)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(around(128, 128)).toEqual([121, 122, 123, 124, 125, 126, 127, 128]);
    expect(around(3, 2)).toEqual([1, 2, 3]);
  });
  it('leaves out a page without a picture', () => { expect(nearbyPages([{ index: 1 }], 1)).toEqual([]); });
});
