import { describe, it, expect } from 'vitest';
import { handoffTrimDb, handoffItemFields } from './handoffLevel.js';

describe('handoffTrimDb (a hand-off level is a one-video setting)', () => {
  it('a hand-off at 50 against Video 90 is a -16 dB trim for that video (40 dB curve)', () => {
    expect(handoffTrimDb(50, { channels: { video: { level: 90 } }, curve: { rangeDb: 40 } })).toBe(-16);
  });

  it('snaps the carried level to the grid and follows the screen curve', () => {
    expect(handoffTrimDb(52, { channels: { video: { level: 90 } }, curve: { rangeDb: 60 } })).toBe(-24);
  });

  it('a hand-off at the stored Video level is no trim at all', () => {
    expect(handoffTrimDb(90, { channels: { video: { level: 90 } } })).toBe(0);
  });

  it('0, missing or unreadable carries nothing', () => {
    expect(handoffTrimDb(0, { channels: { video: { level: 90 } } })).toBeNull();
    expect(handoffTrimDb(undefined, { channels: { video: { level: 90 } } })).toBeNull();
    expect(handoffTrimDb('x', { channels: { video: { level: 90 } } })).toBeNull();
    expect(handoffTrimDb(50, null)).toBeNull();
  });
});

describe('handoffItemFields (what a handed-over queue item carries)', () => {
  const view = { channels: { video: { level: 90 } }, curve: { rangeDb: 40 } };

  it('a hand-off at 50 makes that item quieter by its own trim; its place rides along', () => {
    expect(handoffItemFields({ startSeconds: 12, masterVolume: 50 }, view)).toEqual({ handoffSeconds: 12, handoffTrimDb: -16 });
  });

  it('the level rides even without a place, and a place without a level', () => {
    expect(handoffItemFields({ masterVolume: 50 }, view)).toEqual({ handoffTrimDb: -16 });
    expect(handoffItemFields({ startSeconds: 0 }, view)).toEqual({ handoffSeconds: 0 });
  });

  it('an item that was not handed over (the next video) carries nothing', () => {
    expect(handoffItemFields(null, view)).toEqual({});
    expect(handoffItemFields({ masterVolume: 0 }, view)).toEqual({});
  });
});
