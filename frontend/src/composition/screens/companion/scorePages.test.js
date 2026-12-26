import { describe, expect, it } from 'vitest';
import { bookPages, highlightBoxes, loneZoom, openAt, systemsOf } from './scorePages.js';

const cuts = [0, 100, 200, 300, 400, 500];
const systems = [0, 1, 2, 3, 4].map(i => ({ system: i, firstMeasure: i * 4, lastMeasure: i * 4 + 3, top: i * 100 + 20, bottom: i * 100 + 80 }));

describe('bookPages', () => {
  it('puts every system on exactly one page, whole', () => {
    expect(bookPages(cuts, 250).map(({ start, end }) => [start, end])).toEqual([[0, 2], [2, 4], [4, 5]]);
    expect(bookPages(cuts, 1000)).toEqual([{ start: 0, end: 5, top: 0, bottom: 500 }]);
  });
  it('a system taller than the paper still gets its page, and no score has no pages', () => {
    expect(bookPages(cuts, 50)).toHaveLength(5);
    expect(bookPages([], 500)).toEqual([]);
  });
  it('fits a page by its ink, with a margin that stays inside the cut', () => {
    const inked = Object.assign([0, 100, 200], { ink: [[5, 80], [130, 170]] });
    expect(bookPages(inked, 180)).toEqual([{ start: 0, end: 2, top: 0, bottom: 180 }]);
  });
});

it('systemsOf finds every system a run of measures touches', () => {
  expect(systemsOf(systems, 0, 0)).toEqual([0, 0]);
  expect(systemsOf(systems, 3, 8)).toEqual([0, 2]);
  expect(systemsOf(systems, 40, 44)).toBeNull();
});

describe('openAt', () => {
  const pages = bookPages(cuts, 100); // a system a page
  it('stays while the highlight shows, and turns by the leaf when it does not', () => {
    expect(openAt(pages, 0, [0, 0])).toBe(0);
    expect(openAt(pages, 0, [1, 1])).toBe(0);
    expect(openAt(pages, 0, [2, 2])).toBe(2);
    expect(openAt(pages, 2, [1, 1])).toBe(0);
    expect(openAt(pages, 0, [4, 4])).toBe(4);
  });
  it('opens between leaves for a highlight that runs over the turn', () => {
    expect(openAt(pages, 0, [1, 2])).toBe(1);
    expect(openAt(pages, 1, [2, 2])).toBe(1);
  });
  it('stays put when the bars are not in the file', () => expect(openAt(pages, 2, null)).toBe(2));
});

it('loneZoom fills the room, up to 1.8 times and never smaller', () => {
  expect(loneZoom({ width: 800, height: 100 }, { width: 1700, height: 880 })).toBe(1.8);
  expect(loneZoom({ width: 800, height: 800 }, { width: 1700, height: 880 })).toBeCloseTo(1.1);
  expect(loneZoom({ width: 800, height: 900 }, { width: 1700, height: 880 })).toBe(1);
});

it('highlightBoxes draws one box a system, over only the bars asked for', () => {
  const rects = systems.flatMap(system => [0, 1, 2, 3].map(i => ({ left: i * 50, right: i * 50 + 50, top: 0, bottom: 0, system: system.system })));
  rects[5] = null; // a bar the engraver gave no box
  expect(highlightBoxes({ rects, systems, cuts, from: 2, to: 6 })).toEqual([
    { system: 0, left: 100, right: 200, top: 20, bottom: 80 },
    { system: 1, left: 0, right: 150, top: 120, bottom: 180 },
  ]);
});
