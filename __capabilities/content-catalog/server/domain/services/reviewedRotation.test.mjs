import { it, expect } from 'vitest';
import { rotateGroups } from './reviewedRotation.mjs';
it('cycles through groups and exhausts each without repeats', () => {
  expect(rotateGroups([['a','b'],['c'],['d','e']],0)).toEqual(['a','c','d','b','e']);
  expect(rotateGroups([[],['c'],['d']],0)).toEqual(['c','d']);
  expect(rotateGroups([['1987','1992','2026']],1)).toEqual(['1992','2026','1987']);
});
