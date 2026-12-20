import { expect, it } from 'vitest';
import { rhythmGuideAt } from './rhythmGuide.js';

it('approaches the next X and pulses on the beat', () => {
  expect(rhythmGuideAt(250, [0,500], 500)).toMatchObject({index:0, fraction:0.5, anticipation:0.5});
  expect(rhythmGuideAt(500, [0,500], 500).pulse).toBe(1);
});

it('lights a pickup before the first tap and keeps pulsing across rests', () => {
  expect(rhythmGuideAt(0, [250,2250], 500)).toMatchObject({ index: -1, anticipation: 0.5 });
  expect(rhythmGuideAt(250, [250,2250], 500).pulse).toBe(0);
  expect(rhythmGuideAt(1000, [250,2250], 500)).toEqual({ index: 0, fraction: 0.375, anticipation: 0, pulse: 1 });
  expect(rhythmGuideAt(2500, [250,2250], 500)).toMatchObject({ index: 1, anticipation: 0, pulse: 1 });
});
