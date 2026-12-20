import { expect, it } from 'vitest';
import { goldGuidePhases } from './goldGuide.js';

const timed = { mode: 'cued', track: 'gold', tempoPercent: 50 };
const rhythm = { ...timed, rhythm: true };
it('models a short passage, follows through eight bars, and avoids long or repeated playback', () => {
  expect(goldGuidePhases(rhythm, { first: true, measures: 4, join: false })).toEqual(['listen','follow','echo']);
  expect(goldGuidePhases(timed, { first: true, measures: 12, join: true })).toEqual(['echo']);
  expect(goldGuidePhases(timed, { first: true, measures: 2, join: true })).toEqual(['follow','echo']);
  for (const measures of [5, 8]) expect(goldGuidePhases(timed, { first: true, measures })).toEqual(['follow','echo']);
  expect(goldGuidePhases(timed, { first: false, measures: 3 })).toEqual(['echo']);
  for (const override of [{ review: true }, { depth: 1 }, { mastery: true }, { tempoPercent: 100 }, { mode: 'free' }]) {
    expect(goldGuidePhases({ ...timed, ...override }, { first: true, measures: 1 })).toEqual(['echo']);
  }
});
