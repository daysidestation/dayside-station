import { describe, expect, it } from 'vitest';
import { DefaultMediaProgressClassifier } from './DefaultMediaProgressClassifier.mjs';

const judge = (progress, duration = 1800) => new DefaultMediaProgressClassifier().classify(
  { playhead: 0, duration, watchTime: 0, percent: duration ? Math.round(((progress.playhead ?? 0) / duration) * 100) : 0, ...progress },
  { duration },
);

describe('media progress classification', () => {
  it('keeps an item that was started but not finished in progress', () => {
    expect(judge({ playhead: 600, playCount: 1 })).toBe('in_progress');
    expect(judge({ playhead: 600, playCount: 4 })).toBe('in_progress');
  });

  it('keeps an item finished once watched while it is played again', () => {
    expect(judge({ playhead: 600, playCount: 2, completedAt: '2026-12-01 20:00:00' })).toBe('watched');
  });

  it('counts a skipped item as done', () => {
    expect(judge({ playhead: 600, playCount: 1, skipped: true })).toBe('watched');
  });

  it('counts a play with no place kept as watched', () => {
    expect(judge({ playCount: 1 })).toBe('watched');
    expect(judge({})).toBe('unwatched');
  });

  it('forgives the last two minutes of a long item only', () => {
    expect(judge({ playhead: 1000, playCount: 1 }, 1100)).toBe('watched');
    expect(judge({ playhead: 10, playCount: 1 }, 90)).toBe('in_progress');
    expect(judge({ playhead: 88, playCount: 1, watchTime: 88 }, 90)).toBe('watched');
  });
});
