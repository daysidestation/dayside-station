import { describe, it, expect } from 'vitest';
import {
  budgetStudyDate, emptyDay, applyOpen, applySettle, applyClose, applyEarnedCredit, balanceFor,
} from './gameBudget.mjs';

const AT = '2026-08-27T20:00:00.000Z';
const CFG = { dailyMinutes: 45, deviceDailyMinutes: 120, users: { kid_a: { dailyMinutes: 30 } } };

const open = (day, over = {}) => applyOpen(day, {
  sessionId: 'sess_1', learnerId: 'kid_a', deviceId: 'kiosk', at: AT, staleAfterSeconds: 900, ...over,
});

describe('budgetStudyDate', () => {
  it('rolls at the 4am study boundary, not midnight (D6)', () => {
    // 2026-08-28T09:59:00Z is 02:59 in America/Los_Angeles — still the 27th's study day.
    expect(budgetStudyDate('2026-08-28T09:59:00.000Z', 'America/Los_Angeles')).toBe('2026-08-27');
    expect(budgetStudyDate('2026-08-28T12:01:00.000Z', 'America/Los_Angeles')).toBe('2026-08-28');
  });

  it('requires a timezone rather than silently falling back to UTC (D6)', () => {
    expect(() => budgetStudyDate(AT)).toThrow(/timezone/);
    expect(() => budgetStudyDate(AT, '')).toThrow(/timezone/);
    expect(() => budgetStudyDate(AT, null)).toThrow(/timezone/);
  });
});

describe('applySettle — hold-and-settle high-water (D4)', () => {
  it('charges only the newly crossed seconds and is idempotent on retry', () => {
    let { day } = open(emptyDay('2026-08-27'));
    ({ day } = applySettle(day, { sessionId: 'sess_1', cumulativeSeconds: 60, at: AT }));
    const again = applySettle(day, { sessionId: 'sess_1', cumulativeSeconds: 60, at: AT });
    expect(again.chargedSeconds).toBe(0);                       // exact retry = no-op
    ({ day } = applySettle(again.day, { sessionId: 'sess_1', cumulativeSeconds: 90, at: AT }));
    expect(day.learners.kid_a.totalSeconds).toBe(90);
    expect(day.device.totalSeconds).toBe(90);                   // one transaction, never drift (design)
  });

  it('a cumulative BELOW the recorded high-water charges nothing (client restarted at zero)', () => {
    let { day } = open(emptyDay('2026-08-27'));
    ({ day } = applySettle(day, { sessionId: 'sess_1', cumulativeSeconds: 300, at: AT }));
    const res = applySettle(day, { sessionId: 'sess_1', cumulativeSeconds: 10, at: AT });
    expect(res.chargedSeconds).toBe(0);
    expect(res.day.sessions.sess_1.cumulativeSeconds).toBe(300); // high-water never regresses
  });

  it('throws on a sessionId absent from the day', () => {
    const day = emptyDay('2026-08-27');
    expect(() => applySettle(day, { sessionId: 'ghost', cumulativeSeconds: 10, at: AT }))
      .toThrow('unknown session');
  });

  // `day.sessions['__proto__']` on a plain object reads back
  // `Object.prototype` itself — truthy, so a bare `if (!s) throw` misses it —
  // and the mutations right after (`s.cumulativeSeconds = ...`) would then
  // land ON `Object.prototype`: every object in the PROCESS inherits that
  // property until restart. `constructor`/`prototype` are the same class of
  // bug via other inherited/own properties. Each must be treated as an
  // unknown session (Object.hasOwn, not truthiness), and — the real
  // assertion — the global Object.prototype must come out clean afterward.
  it.each(['__proto__', 'constructor', 'prototype'])(
    'rejects sessionId %j as unknown rather than reading the prototype chain, and does not pollute Object.prototype',
    (pollutedId) => {
      const day = emptyDay('2026-08-27');
      expect(() => applySettle(day, { sessionId: pollutedId, cumulativeSeconds: 10, at: AT }))
        .toThrow('unknown session');
      // eslint-disable-next-line no-new-object
      expect(({}).cumulativeSeconds).toBeUndefined();
      expect(({}).lastSettleAt).toBeUndefined();
    },
  );
});

describe('applyOpen — one open session per learner, stale adoption (design metering §additions)', () => {
  it('re-opening a FRESH session adopts it and returns the server cumulative', () => {
    let { day } = open(emptyDay('2026-08-27'));
    ({ day } = applySettle(day, { sessionId: 'sess_1', cumulativeSeconds: 120, at: AT }));
    const r = open(day, { sessionId: 'sess_2', at: '2026-08-27T20:03:00.000Z' }); // 180s later < 900
    expect(r.adopted).toBe(true);
    expect(r.sessionId).toBe('sess_1');            // same session — double-spend guard
    expect(r.cumulativeSeconds).toBe(120);         // client seeds from this, not zero
  });

  it('a STALE session is closed at its high-water and a fresh one opens at zero', () => {
    let { day } = open(emptyDay('2026-08-27'));
    ({ day } = applySettle(day, { sessionId: 'sess_1', cumulativeSeconds: 120, at: AT }));
    const r = open(day, { sessionId: 'sess_2', at: '2026-08-27T21:00:00.000Z' }); // 3600s > 900
    expect(r.adopted).toBe(false);
    expect(r.sessionId).toBe('sess_2');
    expect(r.cumulativeSeconds).toBe(0);
    expect(r.day.sessions.sess_1.closed).toBe(true);
    expect(r.day.learners.kid_a.totalSeconds).toBe(120); // the tail was already charged, not lost
  });
});

describe('balanceFor', () => {
  it('per-learner override beats dailyMinutes, and device cap is checked in series (D1)', () => {
    let { day } = open(emptyDay('2026-08-27'));
    ({ day } = applySettle(day, { sessionId: 'sess_1', cumulativeSeconds: 600, at: AT }));
    const b = balanceFor(day, CFG, 'kid_a');
    expect(b.learnerSecondsLeft).toBe(30 * 60 - 600);   // override 30, not 45
    expect(b.deviceSecondsLeft).toBe(120 * 60 - 600);
    expect(b.secondsLeft).toBe(Math.min(b.learnerSecondsLeft, b.deviceSecondsLeft));
  });

  it('an unknown learner has the full default allowance', () => {
    const b = balanceFor(emptyDay('2026-08-27'), CFG, 'kid_b');
    expect(b.learnerSecondsLeft).toBe(45 * 60);
  });
});

describe('earned budget credits', () => {
  it('credits one assessment once and spends only what the learner earned', () => {
    const cfg = {
      source: 'earned', earned: { perPassMinutes: 10, maxDailyMinutes: 20 },
      deviceDailyMinutes: 120, users: {},
    };
    let day = emptyDay('2026-08-27');
    let result = applyEarnedCredit(day, {
      assessmentId: 'attempt-1', learnerId: 'kid_a', earnedSeconds: 600, at: AT,
    });
    day = result.day;
    expect(result).toMatchObject({ duplicate: false, creditedSeconds: 600 });
    expect(balanceFor(day, cfg, 'kid_a').learnerSecondsLeft).toBe(600);
    result = applyEarnedCredit(day, {
      assessmentId: 'attempt-1', learnerId: 'kid_a', earnedSeconds: 600, at: AT,
    });
    expect(result).toMatchObject({ duplicate: true, creditedSeconds: 0 });
    expect(result.day.learners.kid_a.earnedSeconds).toBe(600);
  });

  it('caps the available earned balance at the household max even if several passes arrive', () => {
    const cfg = {
      source: 'earned', earned: { perPassMinutes: 10, maxDailyMinutes: 15 },
      deviceDailyMinutes: 120, users: {},
    };
    let day = applyEarnedCredit(emptyDay('2026-08-27'), {
      assessmentId: 'attempt-1', learnerId: 'kid_a', earnedSeconds: 600, at: AT,
    }).day;
    day = applyEarnedCredit(day, {
      assessmentId: 'attempt-2', learnerId: 'kid_a', earnedSeconds: 600, at: AT,
    }).day;
    expect(balanceFor(day, cfg, 'kid_a').learnerSecondsLeft).toBe(900);
  });
});

describe('balanceFor — null is no limit, the rule can be switched off, a typo stays loud', () => {
  const spent = (seconds, learner = 'kid_a') => {
    const day = emptyDay('2026-08-27');
    day.learners[learner] = { totalSeconds: seconds };
    day.device.totalSeconds = seconds + 100;
    return day;
  };

  it('a missing or null dailyMinutes is no limit for the child, and the time is still counted', () => {
    for (const cfg of [{ enabled: true, deviceDailyMinutes: 120 }, { enabled: true, dailyMinutes: null, deviceDailyMinutes: 120 }]) {
      const b = balanceFor(spent(600), cfg, 'kid_a');
      expect(b).toMatchObject({
        learnerLimited: false, learnerSecondsLeft: null, deviceSecondsLeft: 120 * 60 - 700,
        secondsLeft: 120 * 60 - 700, learnerSecondsToday: 600, deviceSecondsToday: 700, limited: true,
      });
    }
  });

  it('a missing or null deviceDailyMinutes is no device cap', () => {
    const b = balanceFor(spent(600), { enabled: true, dailyMinutes: 45, deviceDailyMinutes: null }, 'kid_a');
    expect(b).toMatchObject({ deviceLimited: false, deviceSecondsLeft: null, secondsLeft: 45 * 60 - 600, limited: true });
  });

  it('nothing set is no limit at all, and still says what was played today', () => {
    expect(balanceFor(spent(600), { enabled: true }, 'kid_a')).toEqual({
      limited: false, learnerLimited: false, deviceLimited: false,
      learnerSecondsLeft: null, deviceSecondsLeft: null, secondsLeft: null,
      learnerSecondsToday: 600, deviceSecondsToday: 700,
    });
  });

  it('enabled:false (or no gameLimit block) switches the rule off for everyone', () => {
    const cfg = { enabled: false, dailyMinutes: 45, deviceDailyMinutes: 120 };
    expect(balanceFor(spent(9000), cfg, 'kid_a')).toMatchObject({ limited: false, secondsLeft: null, learnerSecondsToday: 9000 });
    expect(balanceFor(spent(9000), {}, 'kid_a')).toMatchObject({ limited: false, secondsLeft: null });
  });

  it('a child can be taken off the rule, or given no limit, while the others keep theirs', () => {
    const cfg = {
      enabled: true, dailyMinutes: 45, deviceDailyMinutes: 120,
      users: { parent: { enabled: false }, teen: { dailyMinutes: null }, kid_a: { dailyMinutes: 30 } },
    };
    expect(balanceFor(spent(9000, 'parent'), cfg, 'parent')).toMatchObject({ limited: false, secondsLeft: null });
    // Unlimited for the child, but the device cap still stands for them.
    expect(balanceFor(spent(600, 'teen'), cfg, 'teen')).toMatchObject({ learnerLimited: false, deviceLimited: true, secondsLeft: 120 * 60 - 700 });
    expect(balanceFor(spent(600), cfg, 'kid_a').learnerSecondsLeft).toBe(30 * 60 - 600);
    expect(balanceFor(spent(600, 'kid_b'), cfg, 'kid_b').learnerSecondsLeft).toBe(45 * 60 - 600);
  });

  it('a value that is set but not a positive number is still a loud config error', () => {
    expect(() => balanceFor(emptyDay('2026-08-27'), { enabled: true, dailyMinutes: -5 }, 'kid_b')).toThrow('dailyMinutes');
    expect(() => balanceFor(emptyDay('2026-08-27'), { enabled: true, dailyMinutes: '45' }, 'kid_b')).toThrow('dailyMinutes');
    expect(() => balanceFor(emptyDay('2026-08-27'), { enabled: true, deviceDailyMinutes: 0 }, 'kid_b')).toThrow('deviceDailyMinutes');
    expect(() => balanceFor(emptyDay('2026-08-27'), { enabled: true, users: { kid_b: { dailyMinutes: 'x' } } }, 'kid_b')).toThrow('dailyMinutes');
  });
});

describe('applyClose', () => {
  it('settles the final cumulative then marks closed; further settles throw', () => {
    let { day } = open(emptyDay('2026-08-27'));
    ({ day } = applyClose(day, { sessionId: 'sess_1', cumulativeSeconds: 45, at: AT }));
    expect(day.sessions.sess_1.closed).toBe(true);
    expect(day.learners.kid_a.totalSeconds).toBe(45);
    expect(() => applySettle(day, { sessionId: 'sess_1', cumulativeSeconds: 60, at: AT }))
      .toThrow('session closed');
  });

  it('is idempotent: closing an already-closed session is a no-op, not an error (unmount/depletion race)', () => {
    let { day } = open(emptyDay('2026-08-27'));
    ({ day } = applyClose(day, { sessionId: 'sess_1', cumulativeSeconds: 45, at: AT }));
    const again = applyClose(day, { sessionId: 'sess_1', cumulativeSeconds: 999, at: AT });
    expect(again.chargedSeconds).toBe(0);
    expect(again.day.learners.kid_a.totalSeconds).toBe(45); // the second call's cumulative is ignored
  });

  it('throws on a sessionId absent from the day', () => {
    const day = emptyDay('2026-08-27');
    expect(() => applyClose(day, { sessionId: 'ghost', cumulativeSeconds: 10, at: AT }))
      .toThrow('unknown session');
  });

  // Same prototype-pollution vector as applySettle (see that describe block
  // for the full explanation) — applyClose reads `day.sessions[sessionId]`
  // directly too, so it needs the identical Object.hasOwn guard.
  it.each(['__proto__', 'constructor', 'prototype'])(
    'rejects sessionId %j as unknown rather than reading the prototype chain, and does not pollute Object.prototype',
    (pollutedId) => {
      const day = emptyDay('2026-08-27');
      expect(() => applyClose(day, { sessionId: pollutedId, cumulativeSeconds: 10, at: AT }))
        .toThrow('unknown session');
      // eslint-disable-next-line no-new-object
      expect(({}).cumulativeSeconds).toBeUndefined();
      expect(({}).closed).toBeUndefined();
    },
  );
});

// J15-E: Piano game time is its own unit and its own book. It counts seconds
// of a household study day; Arcade paid time counts milliseconds of a market
// grant. Neither is converted into the other.
describe('Piano game time stays in study-day seconds', () => {
  it('a resumed meter is adopted and charged only for the increase, in seconds', () => {
    let { day } = open(emptyDay('2026-08-27'));
    ({ day } = applySettle(day, { sessionId: 'sess_1', cumulativeSeconds: 60, at: AT }));
    const resumed = open(day, { sessionId: 'sess_after_restart' });
    expect(resumed).toMatchObject({ adopted: true, sessionId: 'sess_1', cumulativeSeconds: 60 });
    const next = applySettle(resumed.day, { sessionId: 'sess_1', cumulativeSeconds: 61, at: AT });
    expect(next.chargedSeconds).toBe(1);
    expect(next.day.learners.kid_a.totalSeconds).toBe(61);
  });

  it('nothing it stores or answers is in Arcade milliseconds or names a market grant', () => {
    let { day } = open(emptyDay('2026-08-27'));
    ({ day } = applySettle(day, { sessionId: 'sess_1', cumulativeSeconds: 90, at: AT }));
    ({ day } = applyEarnedCredit(day, { assessmentId: 'a1', learnerId: 'kid_a', earnedSeconds: 600, at: AT }));
    const names = [];
    const walk = (v) => { if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { names.push(k); walk(x); } };
    walk(day); walk(balanceFor(day, CFG, 'kid_a'));
    expect(names.filter((k) => /Ms$|grant|playedMs|offsetMs/i.test(k))).toEqual([]);
    expect(balanceFor(day, CFG, 'kid_a')).toMatchObject({ learnerSecondsToday: 90, secondsLeft: 30 * 60 - 90 });
  });
});
