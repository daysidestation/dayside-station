import { expect, it, vi } from 'vitest';
import { rowsOfDay } from './rowsOfDay.mjs';
import { LastfmExtractor } from './LastfmExtractor.mjs';

it('works out each row\'s day once for a whole range, in stored order, and again for a new load', () => {
  const rows = [{ id: 1, day: 'a' }, { id: 2, day: 'b' }, { id: 3, day: 'a' }, { id: 4 }];
  const dayOf = vi.fn((row) => row.day);
  expect(rowsOfDay(rows, 'a', dayOf).map((row) => row.id)).toEqual([1, 3]);
  expect(rowsOfDay(rows, 'b', dayOf).map((row) => row.id)).toEqual([2]);
  expect(rowsOfDay(rows, 'c', dayOf)).toEqual([]);
  expect(dayOf).toHaveBeenCalledTimes(4);
  expect(rowsOfDay([{ id: 5, day: 'a' }], 'a', dayOf).map((row) => row.id)).toEqual([5]);
});

it('music lands on the day it was heard in the listener\'s zone', () => {
  const heard = { artist: 'A', title: 'T', album: 'B', timestamp: Date.parse('2026-11-08T05:30:00Z') / 1000 };
  const extractor = new LastfmExtractor();
  expect(extractor.extractForDate([heard], '2026-11-07')).toMatchObject([{ title: 'T', time: '10:30 PM' }]);
  expect(extractor.extractForDate([heard], '2026-11-08')).toBeNull();
});
