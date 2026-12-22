import { it, expect } from 'vitest';
import { memoDuration } from './memoDuration.mjs';

it('two takes', () => {
  expect([9455,6951].map(ms=>memoDuration(1000,1000+ms))).toEqual([9,7]);
});

it('bounds', () => {
  expect([0,-1,NaN,300001].map(n=>memoDuration(0,n))).toEqual([null,null,null,null]);
  expect(memoDuration(undefined, 1000)).toBeNull();
  expect(memoDuration(0, undefined)).toBeNull();
  expect(memoDuration('0', 1000)).toBeNull();
  expect(memoDuration(0, '1000')).toBeNull();
  expect(memoDuration(Infinity, 1000)).toBeNull();
  expect(memoDuration(0, 300000)).toBe(300);
  expect(memoDuration(0, 1)).toBe(1);
});
