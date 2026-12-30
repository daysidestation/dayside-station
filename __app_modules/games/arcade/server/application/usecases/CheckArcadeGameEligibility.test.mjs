import { describe, it, expect } from 'vitest';
import { CheckArcadeGameEligibility } from "./CheckArcadeGameEligibility.mjs";

const quiet = { info() {}, warn() {} };
const tue16 = () => new Date('2026-09-15T16:00:00');
const build = (over = {}) => new CheckArcadeGameEligibility({ now: tue16, logger: quiet, ...over });

describe('CheckArcadeGameEligibility', () => {
  it('allows play when nothing is configured', async () => {
    expect(await build().execute({})).toEqual({ allowed: true, reasons: [] });
  });

  it('applies the household policy', async () => {
    const c = build({ policyFor: async () => ({ windows: [{ days: ['sat'] }] }) });
    expect((await c.execute({})).reasons).toContain('outside_play_window');
  });

  it('consults assertions about the person', async () => {
    const policy = async () => ({ requires: ['school-day-complete'] });
    const blocked = build({ policyFor: policy, assertionsFor: async () => [] });
    expect((await blocked.execute({ userId: 'child' })).allowed).toBe(false);
    const done = build({ policyFor: policy, assertionsFor: async () => ['school-day-complete'] });
    expect((await done.execute({ userId: 'child' })).allowed).toBe(true);
  });

  it('refuses new play on a device the meter cannot see', async () => {
    const c = build({ isBlocked: (d) => d === 'tv' });
    const r = await c.execute({ deviceId: 'tv' });
    expect(r.allowed).toBe(false);
    expect(r.reasons).toContain('device_unobservable');
  });

  it('counts controllers for a group title', async () => {
    const c = build({
      policyFor: async () => ({ titles: { 'x:1': { min_players: 2 } } }),
      controllersFor: async () => 1,
    });
    expect((await c.execute({ contentId: 'x:1' })).reasons).toContain('needs_2_controllers');
  });
});

describe('CheckArcadeGameEligibility — play windows', () => {
  // 13:00 UTC on a Tuesday is 16:00 in Nairobi and 22:00 in Tokyo.
  const at = () => new Date('2026-09-15T13:00:00Z');
  const windows = [{ days: ['tue'], from: '15:00', to: '17:00' }];
  const ask = (over, userId = 'child-a') => build({ now: at, policyFor: () => ({ windows }), ...over }).execute({ userId, contentId: 'x:1' });

  it('are read in the household\'s timezone', async () => {
    expect((await ask({ timezoneFor: () => 'Africa/Nairobi' })).allowed).toBe(true);
    expect((await ask({ timezoneFor: () => 'Asia/Tokyo' })).reasons).toEqual(['outside_play_window']);
  });

  it('bind children and people nobody knows, not parents; the title\'s own windows too', async () => {
    const closed = { timezoneFor: () => 'Asia/Tokyo', isParent: id => id === 'adult-a' };
    expect((await ask(closed, 'adult-a')).allowed).toBe(true);
    for (const id of ['child-a', null]) expect((await ask(closed, id)).allowed).toBe(false);
    expect((await ask({ ...closed, policyFor: () => ({ titles: { 'x:1': { windows } } }) }, 'adult-a')).allowed).toBe(true);
  });

  it('are the only rule a parent is free of', async () => {
    const closed = { isParent: () => true, policyFor: () => ({ windows: [{ days: ['sat'] , from: '01:00', to: '02:00' }], requires: ['chores'] }) };
    expect((await ask(closed, 'adult-a')).reasons).toEqual(['requires:chores']);
  });

  it('bind the person when nobody can say who is a parent', async () => {
    expect((await ask({ timezoneFor: () => 'Asia/Tokyo', isParent: () => { throw new Error('unreadable'); } }, 'adult-a')).allowed).toBe(false);
  });
});

describe('CheckArcadeGameEligibility — an input we cannot gather is not a refusal', () => {
  it('still allows play when the policy source fails', async () => {
    const c = build({ policyFor: async () => { throw new Error('config down'); } });
    expect((await c.execute({})).allowed).toBe(true);
  });

  it('still allows play when the assertion source fails', async () => {
    const c = build({
      policyFor: async () => ({ requires: [] }),
      assertionsFor: async () => { throw new Error('gates down'); },
    });
    expect((await c.execute({ userId: 'child' })).allowed).toBe(true);
  });

  it('does not refuse on controllers it could not count', async () => {
    const c = build({
      policyFor: async () => ({ titles: { 'x:1': { min_players: 2 } } }),
      controllersFor: async () => { throw new Error('adb gone'); },
    });
    expect((await c.execute({ contentId: 'x:1' })).allowed).toBe(true);
  });

  it('but a blocked device still refuses, because that hole must stay closed', async () => {
    const c = build({
      policyFor: async () => { throw new Error('config down'); },
      isBlocked: () => true,
    });
    expect((await c.execute({ deviceId: 'tv' })).allowed).toBe(false);
  });
  it('refuses when the grant source says there is no paid time on the device', async () => {
    const asked = [];
    const check = new CheckArcadeGameEligibility({ playTimeFor: async (q) => { asked.push(q); return { allowed: false, reason: 'no_play_time' }; }, logger: { info() {}, warn() {} } });
    expect(await check.execute({ deviceId: 'livingroom-tv' })).toEqual({ allowed: false, reasons: ['no_play_time'] });
    expect(asked).toEqual([{ userId: null, deviceId: 'livingroom-tv' }]);
  });
  it('allows when paid time is there, or the grant source has no opinion or fails', async () => {
    const quiet = { info() {}, warn() {} };
    expect((await new CheckArcadeGameEligibility({ playTimeFor: async () => ({ allowed: true, via: 'remote-start' }), logger: quiet }).execute({ deviceId: 'd' })).allowed).toBe(true);
    expect((await new CheckArcadeGameEligibility({ playTimeFor: async () => null, logger: quiet }).execute({ deviceId: 'd' })).allowed).toBe(true);
    expect((await new CheckArcadeGameEligibility({ playTimeFor: async () => { throw new Error('down'); }, logger: quiet }).execute({ deviceId: 'd' })).allowed).toBe(true);
  });
});
