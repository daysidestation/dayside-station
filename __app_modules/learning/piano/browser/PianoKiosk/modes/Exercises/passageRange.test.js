import { expect, it } from 'vitest';
import { passageRange } from './passageRange.js';

it('printed bars count from 1, indices from 0', () => {
  expect(passageRange({ measures: [1, 2] })).toEqual({ start: 0, end: 1 });
  expect(passageRange({ measures: [1, 2], rangeIndices: { start: 8, end: 11 } })).toEqual({ start: 8, end: 11 });
});
it('no readable range is the whole score', () => {
  for (const measures of [null, [null, null], [0, 2], [3, 2], [1.5, 2], [1]]) expect(passageRange({ measures })).toBeNull();
});
