import { describe, it, expect } from 'vitest';
import { effectiveContentLevel, planContentLevel, contentTrimTarget } from './contentLevel.mjs';

describe('effectiveContentLevel', () => {
  it('is the channel level when no trim applies', () => {
    expect(effectiveContentLevel({ channelLevel: 70 }).level).toBeCloseTo(70, 6);
  });

  it('carries the asset and content trims on the household curve (2 dB a step of 5)', () => {
    // Video 50 (−20 dB), plex:* −4.9, show −19.1 → −44 dB: below the range, yet audible.
    const r = effectiveContentLevel({ channelLevel: 50, fixedTrimDb: -4.9, contentTrimDb: -19.1 });
    expect(r.db).toBeCloseTo(-44, 6);
    expect(r.level).toBe(0);
    expect(r.audible).toBe(true);
    expect(effectiveContentLevel({ channelLevel: 90, fixedTrimDb: -4.9 }).level).toBeCloseTo(77.75, 6);
  });

  it('is 0 and not audible when the channel is muted or at 0', () => {
    expect(effectiveContentLevel({ channelLevel: 80, muted: true })).toMatchObject({ level: 0, audible: false });
    expect(effectiveContentLevel({ channelLevel: 0 })).toMatchObject({ level: 0, audible: false });
  });
});

describe('planContentLevel', () => {
  const at = (plan, fixedTrimDb) => effectiveContentLevel({ channelLevel: plan.channelLevel, fixedTrimDb, contentTrimDb: plan.contentTrimDb }).level;

  it('moves only the content trim while the trim can carry the target', () => {
    const plan = planContentLevel({ target: 60, channelLevel: 90, fixedTrimDb: -4.9 });
    expect(plan.channelLevel).toBe(90);
    expect(plan.contentTrimDb).toBeCloseTo(-7.1, 6);
    expect(at(plan, -4.9)).toBeCloseTo(60, 0);
  });

  it('past the trim maximum (+20 dB), raises the channel (snapped up) so up is always louder', () => {
    // Video 20 (−32 dB), plex:* −4.9: 80 (−8 dB) needs +28.9, past +20.
    const plan = planContentLevel({ target: 80, channelLevel: 20, fixedTrimDb: -4.9 });
    expect(plan.contentTrimDb).toBeLessThanOrEqual(20);
    expect(plan.channelLevel).toBeGreaterThan(20);
    expect(plan.channelLevel % 5).toBe(0);
    expect(at(plan, -4.9)).toBeGreaterThanOrEqual(80 - 1e-6);
  });

  it('past the trim floor, lowers the channel (snapped down) so down is always quieter', () => {
    const plan = planContentLevel({ target: 10, channelLevel: 100, fixedTrimDb: 0, rangeDb: 40 });
    // 10 → −36 dB: a trim of −36 fits, so the channel stays.
    expect(plan).toEqual({ contentTrimDb: -36, channelLevel: 100 });
    const deep = planContentLevel({ target: 5, channelLevel: 100, fixedTrimDb: 50 });
    expect(deep.channelLevel).toBeLessThan(100);
  });

  it('keeps the summed trim inside the trim range (the gain equation clamps the sum)', () => {
    // fixed +10: the content trim may add only +10 more before the sum hits +20.
    const plan = planContentLevel({ target: 100, channelLevel: 30, fixedTrimDb: 10 });
    expect(plan.contentTrimDb).toBeLessThanOrEqual(10);
    expect(plan.channelLevel).toBeGreaterThan(30);
    expect(at(plan, 10)).toBeGreaterThanOrEqual(100 - 1e-6);
  });

  it('a muted or zeroed channel starts from one step', () => {
    const plan = planContentLevel({ target: 50, channelLevel: 0 });
    expect(plan.channelLevel).toBeGreaterThan(0);
  });

  it('every target up from the incident state is louder than the one below it', () => {
    let previous = -Infinity;
    for (let target = 10; target <= 100; target += 10) {
      const plan = planContentLevel({ target, channelLevel: 50, fixedTrimDb: -4.9 });
      const db = effectiveContentLevel({ channelLevel: plan.channelLevel, fixedTrimDb: -4.9, contentTrimDb: plan.contentTrimDb }).db;
      expect(db).toBeGreaterThan(previous);
      previous = db;
    }
  });
});

describe('contentTrimTarget', () => {
  const sels = ['plex:1', 'plex:show:9'];
  it('is the source trim selector when nothing more specific is in effect', () => {
    expect(contentTrimTarget({}, sels, 'plex:show:9')).toBe('plex:show:9');
    expect(contentTrimTarget({ 'plex:show:9': -19.1 }, sels, 'plex:show:9')).toBe('plex:show:9');
  });
  it('is the episode selector when an episode trim shadows the show', () => {
    expect(contentTrimTarget({ 'plex:1': -3, 'plex:show:9': -19.1 }, sels, 'plex:show:9')).toBe('plex:1');
  });
  it('is null when the source names no trim selector', () => {
    expect(contentTrimTarget({}, sels, null)).toBeNull();
  });
});

describe('on a linear curve', () => {
  const rangeDb = { kind: 'linear', rangeDb: 40 };

  it('the effective level is the level that plays at the same gain', () => {
    // Video 100 with a −6.02 dB trim plays at half gain: level 50 on a linear dial.
    expect(effectiveContentLevel({ channelLevel: 100, contentTrimDb: -6.0206, rangeDb }).level).toBeCloseTo(50, 2);
    expect(effectiveContentLevel({ channelLevel: 50, rangeDb }).level).toBeCloseTo(50, 6);
  });

  it('a move takes the content trim first and lands on the target', () => {
    const plan = planContentLevel({ target: 50, channelLevel: 100, rangeDb });
    expect(plan.channelLevel).toBe(100);
    expect(plan.contentTrimDb).toBeCloseTo(-6, 1);
    expect(effectiveContentLevel({ channelLevel: plan.channelLevel, contentTrimDb: plan.contentTrimDb, rangeDb }).level).toBeCloseTo(50, 0);
  });

  it('past the trim range the channel moves too, and up is never quieter', () => {
    // From Video 10 (−20 dB) the trim alone (+20) reaches 100; with a −10 dB fixed trim it cannot.
    const plan = planContentLevel({ target: 100, channelLevel: 10, fixedTrimDb: -10, rangeDb });
    expect(plan.channelLevel).toBeGreaterThan(10);
    expect(plan.contentTrimDb).toBeLessThanOrEqual(20);
    const landed = effectiveContentLevel({ channelLevel: plan.channelLevel, fixedTrimDb: -10, contentTrimDb: plan.contentTrimDb, rangeDb });
    expect(landed.level).toBeGreaterThan(99); // the trim is kept to 0.1 dB
  });
});
