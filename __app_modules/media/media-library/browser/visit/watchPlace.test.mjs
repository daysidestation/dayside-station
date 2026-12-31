import { describe, expect, it } from 'vitest';
import { clockGap, guessGap, hearClock, nextLag, readWatchPlace, skippedAhead, whereNow } from './watchPlace.mjs';

describe('a place in a video', () => {
  it('takes only a whole one from outside', () => {
    expect(readWatchPlace({ playing: true, position: 3.5, at: 9, more: 1 })).toEqual({ playing: true, position: 3.5, at: 9 });
    for (const raw of [null, {}, { playing: 1, position: 1, at: 1 }, { playing: true, position: -1, at: 1 }, { playing: true, position: NaN, at: 1 }, { playing: true, position: 1, at: 1.5 }]) {
      expect(readWatchPlace(raw)).toBeNull();
    }
  });
  it('moves on while it plays, stands while it is paused, and stops short of the end', () => {
    const place = { playing: true, position: 10, at: 1_000 };
    expect(whereNow(place, { now: 5_000 })).toBe(14);
    expect(whereNow({ ...place, playing: false }, { now: 5_000 })).toBe(10);
    expect(whereNow(place, { now: 500_000, duration: 60 })).toBe(59.25);
  });
  it('allows for a clock that is wrong at either end', () => {
    const place = { playing: true, position: 10, at: 100_000 };
    // This clock is 8 s ahead, and the word took 200 ms.
    expect(clockGap([])).toBeNull();
    let heard = hearClock([], place, 108_200);
    expect(whereNow(place, { now: 108_200, gap: clockGap(heard) })).toBe(10);
    heard = hearClock(heard, { ...place, at: 105_000 }, 113_050);
    expect(clockGap(heard)).toBe(8_050);
    // A late word does not spoil what is known.
    heard = hearClock(heard, { ...place, at: 110_000 }, 121_000);
    expect(clockGap(heard)).toBe(8_050);
    // A clock that is put right is believed after some more words.
    for (let n = 0; n < 8; n += 1) heard = hearClock(heard, { ...place, at: 200_000 + n }, 240_000 + n);
    expect(clockGap(heard)).toBe(40_000);
    // Found on opening the page: old, or from a clock that is ahead.
    expect(guessGap(place, 130_000)).toBe(0);
    expect(guessGap(place, 95_000)).toBe(-5_000);
    expect(guessGap({ ...place, at: 0 }, 95_000)).toBe(0);
  });
  it('tells a skipped scene from time going by', () => {
    const before = { here: 10, at: 1_000 };
    expect(skippedAhead(before, 10.3, 1_250)).toBe(false);
    expect(skippedAhead(before, 14, 5_000)).toBe(false);
    expect(skippedAhead(before, 5, 1_250)).toBe(false);
    expect(skippedAhead(before, 40, 1_250)).toBe(true);
  });
  it('learns how long a jump takes', () => {
    expect(nextLag(0, 2)).toBe(2);
    expect(nextLag(2, -0.5)).toBe(1.5);
    expect(nextLag(10, 40)).toBe(15);
  });
});
