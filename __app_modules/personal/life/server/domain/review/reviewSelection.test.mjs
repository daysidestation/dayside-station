import { describe, expect, it } from 'vitest';
import { SELECTION, bySlice, pickMoments, rankedPool, sample, sliceIndex } from './reviewSelection.mjs';
import { addDays, refKey } from './reviewRules.mjs';

const PERIOD = { start: '2025-01-01', end: '2025-12-27', zone: 'UTC' }; // 360 days, 30 per slice
/** A repeatable stand-in for the random function. */
function seeded(seed = 1) {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}
const make = (slice, n, source = 'calendar', ranked = true) => {
  const date = addDays(PERIOD.start, slice * 30 + (n % 30));
  return { ref: { context: 'lifelog', source, date, key: `k${n}` }, date, source, caption: `c${slice}-${n}`, ranked };
};
const full = (perSlice = 3) => Array.from({ length: 12 }, (_, slice) => Array.from({ length: perSlice }, (_, n) => make(slice, n))).flat();

describe('selection numbers', () => {
  it('are the ones the pilot starts with', () => {
    expect(SELECTION).toEqual({ slices: 12, perSlice: 10, spreadSlices: 3, chunk: 20, timeoutMs: 5000 });
  });
});

describe('sample', () => {
  it('draws without repeats and never more than there are', () => {
    const drawn = sample([1, 2, 3, 4, 5], 3, seeded());
    expect(new Set(drawn).size).toBe(3);
    expect(sample([1, 2], 5, seeded()).sort()).toEqual([1, 2]);
    expect(sample([], 3, seeded())).toEqual([]);
  });
});

describe('slices', () => {
  it('cuts the period into 12 equal slices', () => {
    expect(sliceIndex('2025-01-01', PERIOD)).toBe(0);
    expect(sliceIndex('2025-01-30', PERIOD)).toBe(0);
    expect(sliceIndex('2025-01-31', PERIOD)).toBe(1);
    expect(sliceIndex('2025-12-26', PERIOD)).toBe(11);
    expect(sliceIndex('2024-12-31', PERIOD)).toBe(-1);
    expect(sliceIndex('2025-12-27', PERIOD)).toBe(-1);
  });

  it('puts each candidate in its slice and leaves out dates outside the period', () => {
    const outside = { ...make(0, 0), date: '2026-03-01' };
    const slices = bySlice([...full(2), outside], PERIOD);
    expect(slices).toHaveLength(12);
    expect(slices.every((slice) => slice.length === 2)).toBe(true);
  });

  it('handles a period shorter than 12 days', () => {
    const short = { start: '2025-01-01', end: '2025-01-04', zone: 'UTC' };
    expect(['2025-01-01', '2025-01-02', '2025-01-03'].map((date) => sliceIndex(date, short))).toEqual([0, 4, 8]);
  });
});

describe('rankedPool', () => {
  it('draws at most 10 ranked candidates per slice and never an unranked one', () => {
    const slices = bySlice([
      ...Array.from({ length: 25 }, (_, n) => make(0, n)),
      ...Array.from({ length: 4 }, (_, n) => make(1, n)),
      ...Array.from({ length: 6 }, (_, n) => make(2, n, 'journalist', false)),
    ], PERIOD);
    const pool = rankedPool(slices, seeded());
    expect(pool.filter((c) => sliceIndex(c.date, PERIOD) === 0)).toHaveLength(10);
    expect(pool.filter((c) => sliceIndex(c.date, PERIOD) === 1)).toHaveLength(4);
    expect(pool.some((c) => c.source === 'journalist')).toBe(false);
    expect(pool).toHaveLength(14);
  });
});

describe('pickMoments', () => {
  const ranksFor = (candidates, score) => new Map(candidates.map((c) => [refKey(c.ref), score(c)]));

  it('shows one moment per slice: 9 by model rank and 3 by spread', () => {
    const candidates = full(3);
    const slices = bySlice(candidates, PERIOD);
    const ranks = ranksFor(candidates, (c) => (c.caption.endsWith('-2') ? 0.9 : 0.1));
    const picked = pickMoments({ slices, ranks, shownSources: new Set(), random: seeded(7) });
    expect(picked).toHaveLength(12);
    expect(picked.filter((p) => p.pickedBy === 'model')).toHaveLength(9);
    expect(picked.filter((p) => p.pickedBy === 'spread')).toHaveLength(3);
    expect(new Set(picked.map((p) => sliceIndex(p.candidate.date, PERIOD))).size).toBe(12);
    for (const pick of picked.filter((p) => p.pickedBy === 'model')) expect(pick.candidate.caption.endsWith('-2')).toBe(true);
  });

  it('draws every slice by spread when there are no ranks', () => {
    const picked = pickMoments({ slices: bySlice(full(3), PERIOD), ranks: null, shownSources: new Set(), random: seeded() });
    expect(picked).toHaveLength(12);
    expect(picked.every((p) => p.pickedBy === 'spread')).toBe(true);
  });

  it('prefers a source not shown yet in a spread draw', () => {
    const slices = bySlice([make(0, 1, 'calendar'), make(0, 2, 'calendar'), make(0, 3, 'weight')], PERIOD);
    for (let seed = 1; seed <= 20; seed += 1) {
      const [pick] = pickMoments({ slices, ranks: null, shownSources: new Set(['calendar']), random: seeded(seed) });
      expect(pick.candidate.source).toBe('weight');
    }
  });

  it('counts a source as shown once it has been picked in the same load', () => {
    const slices = bySlice([make(0, 1, 'calendar'), make(1, 1, 'calendar'), make(1, 2, 'weight')], PERIOD);
    for (let seed = 1; seed <= 20; seed += 1) {
      const picked = pickMoments({ slices, ranks: null, shownSources: new Set(), random: seeded(seed) });
      expect(picked.map((p) => p.candidate.source)).toEqual(['calendar', 'weight']);
    }
  });

  it('falls back to a spread draw in a slice where nothing was ranked', () => {
    const journal = [make(0, 1, 'journalist', false), make(0, 2, 'journalist', false)];
    const ranked = Array.from({ length: 11 }, (_, n) => make(n + 1, 0));
    const picked = pickMoments({
      slices: bySlice([...journal, ...ranked], PERIOD), ranks: ranksFor(ranked, () => 0.5), shownSources: new Set(), random: seeded(3),
    });
    const fromJournal = picked.find((p) => p.candidate.source === 'journalist');
    expect(fromJournal.pickedBy).toBe('spread');
    expect(picked).toHaveLength(12);
  });

  it('shows fewer than 12 when slices are empty, and nothing when there is nothing', () => {
    const picked = pickMoments({ slices: bySlice([make(0, 1), make(5, 1)], PERIOD), ranks: null, shownSources: new Set(), random: seeded() });
    expect(picked).toHaveLength(2);
    expect(pickMoments({ slices: bySlice([], PERIOD), ranks: null, shownSources: new Set(), random: seeded() })).toEqual([]);
  });

  it('gives the same picks for the same random function', () => {
    const run = () => pickMoments({ slices: bySlice(full(5), PERIOD), ranks: null, shownSources: new Set(), random: seeded(11) })
      .map((p) => refKey(p.candidate.ref));
    expect(run()).toEqual(run());
  });
});
