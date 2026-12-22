import { describe, it, expect } from 'vitest';
import {
  REFLEX_BALL_DEFAULTS, resolveReflexBallConfig, idleState, applyPunch, applyTick, applyLink, stopRun,
  computeRunStats, judgeRun, punchFromPayload, buildRunRecord, runFromRecord, validateRunRecord, isRunVisible, RUN_SCHEMA,
  dedupeFrame, createRehearsal, OVER_GUARD_MS, LINK_GRACE_MAX_MS,
} from './reflexBall.mjs';
import { ROUND_2026_12_18, ROUND_2026_12_18_EXPECT, roundFrames } from './fixtures/reflexBallRound20261218.mjs';
import { RALLY_LINK_DROP_2026_12_18, RALLY_LINK_DROP_EXPECT, rallyFrames } from './fixtures/reflexBallRallyLinkDrop20261218.mjs';

// Real forces from the two captures in the sensor work (decoder fixtures):
// counters 7..11 and the 76 -> 16 restart run.
const REAL_FORCES = [524, 352, 279, 327, 603, 394, 293, 293, 297, 404, 346, 385];
// Measured rapid fire is 0.14-0.5 s apart (spec): irregular, combos and resets.
const HONEST_GAPS = [450, 140, 220, 500, 180, 310, 160, 420, 260, 140, 380, 200, 470, 150, 330, 240, 190, 410, 280];

// The rule tests below are written against a 1000 ms window; the defaults
// are tested on their own.
const config = resolveReflexBallConfig({ streak_window_ms: 1000, round_idle_ms: 3000, link_wait_ms: 3000 });
const T0 = 1_766_000_000_000;

/** Feed punches (gap before each, force, counter step) through the engine; return final state and all events. */
function play(steps, cfg = config, from = idleState()) {
  let state = from;
  const events = [];
  let at = T0;
  let mono = 10_000;
  let counter = 6;
  steps.forEach((step, i) => {
    if (i > 0) { at += step.gap; mono += step.gap; }
    counter = (counter + 1 + (step.unseen || 0)) % 256;
    const punch = {
      at, mono, localAt: at, force: step.force, counter, unseen: step.unseen || 0,
      counterReset: !!step.counterReset, afterReconnect: !!step.afterReconnect, seq: i + 1,
    };
    const out = applyPunch(state, punch, cfg);
    state = out.state;
    events.push(...out.events);
  });
  return { state, events };
}
const honestSteps = (n = 20) => Array.from({ length: n }, (_, i) => ({ gap: i === 0 ? 0 : HONEST_GAPS[(i - 1) % HONEST_GAPS.length], force: Math.max(300, REAL_FORCES[i % REAL_FORCES.length]) }));

describe('config', () => {
  // 2026-12-18 (108 hits): rhythm gaps 0.3-1.7 s, none in 1.75-2.0 s, breaks
  // 2.0-3.8 s, stops past 4.8 s; the ball drops its link every 7-38 s.
  it('defaults: 2 s per hit keeps a streak, 6 s idle ends the round (+6 s while the link is down), no force floor, record-only anti-cheat over runs of 15', () => {
    expect(REFLEX_BALL_DEFAULTS).toMatchObject({ streak_window_ms: 2000, round_idle_ms: 6000, link_wait_ms: 6000, force_floor: 0 });
    expect(REFLEX_BALL_DEFAULTS.anti_cheat.mode).toBe('record-only');
    expect(REFLEX_BALL_DEFAULTS.anti_cheat.min_streak).toBe(15);
  });
  it('merges household values and drops nonsense', () => {
    const cfg = resolveReflexBallConfig({ streak_window_ms: 800, force_floor: 'x', round_idle_ms: -1, anti_cheat: { mode: 'mark', interval_cv_min: 0.2 } });
    expect(cfg.streak_window_ms).toBe(800);
    expect(cfg.force_floor).toBe(0);
    expect(cfg.round_idle_ms).toBe(6000);
    expect(cfg.anti_cheat).toMatchObject({ mode: 'mark', interval_cv_min: 0.2, min_streak: 15 });
    expect(resolveReflexBallConfig({ anti_cheat: { mode: 'loud' } }).anti_cheat.mode).toBe('record-only');
  });
});

describe('round and streak engine', () => {
  it('the first hit starts a round and a streak; nothing needs pressing', () => {
    const { state, events } = play([{ force: 524 }]);
    expect(events.map((e) => e.type)).toEqual(['round-started', 'started']);
    expect(state.round).toMatchObject({ hits: 1, bestStreak: 1, streaks: 1 });
    expect(state.run.streak).toBe(1);
  });

  it('a hit within the window extends the streak and the round', () => {
    const { state } = play([{ force: 524 }, { gap: 450, force: 352 }, { gap: 140, force: 327 }]);
    expect(state.run.streak).toBe(3);
    expect(state.round).toMatchObject({ hits: 3, bestStreak: 3 });
    expect(state.run.punches.map((p) => p.gapMs)).toEqual([null, 450, 140]);
  });

  it('every hit the ball counts is a hit: no force floor by default (the real 278s count)', () => {
    const { state, events } = play([{ force: 524 }, { gap: 300, force: 278 }], resolveReflexBallConfig({}));
    expect(events.map((e) => e.type)).not.toContain('light');
    expect(state.round.hits).toBe(2);
  });

  it('a household force floor still drops lighter frames', () => {
    const cfg = resolveReflexBallConfig({ streak_window_ms: 1000, force_floor: 280 });
    const { state, events } = play([{ force: 524 }, { gap: 300, force: 279 }, { gap: 300, force: 603 }], cfg);
    expect(events.map((e) => e.type)).toEqual(['round-started', 'started', 'light', 'extended']);
    expect(state.round.hits).toBe(2);
  });

  it('a gap past the window breaks the streak (a fumble) but not the round: that hit starts the next streak', () => {
    const { state, events } = play([{ force: 524 }, { gap: 400, force: 352 }, { gap: 1001, force: 603 }]);
    const ended = events.find((e) => e.type === 'ended');
    expect(ended.run).toMatchObject({ streak: 2, endReason: 'fumble', endedAt: T0 + 400 + 1000 });
    expect(events.map((e) => e.type)).not.toContain('round-ended');
    expect(state.run.streak).toBe(1);
    expect(state.round).toMatchObject({ hits: 3, streaks: 2, bestStreak: 2 });
    expect(state.round.best.streak).toBe(2);
  });

  it('exactly the window still counts', () => {
    expect(play([{ force: 524 }, { gap: 1000, force: 352 }]).state.run.streak).toBe(2);
  });

  it('lost frames are hits: they count toward the round always, and toward the streak when the time per hit fits', () => {
    const fits = play([{ force: 524 }, { gap: 2900, force: 352, unseen: 2 }]);
    expect(fits.state.run).toMatchObject({ streak: 4, inferred: 2 });
    expect(fits.state.round.hits).toBe(4);
    const late = play([{ force: 524 }, { gap: 2001, force: 352, unseen: 1 }]);
    expect(late.events.find((e) => e.type === 'ended').run.endReason).toBe('fumble');
    expect(late.state.round.hits).toBe(3);
    expect(late.state.run.streak).toBe(1);
    // However many the counter says: it is the ball's count.
    expect(play([{ force: 524 }, { gap: 900, force: 352, unseen: 3 }]).state.round.hits).toBe(5);
  });

  it('a ball restart (counter reset) or a reconnect ends nothing; the hit is judged on its gap alone', () => {
    const { state, events } = play([{ force: 500 }, { gap: 700, force: 394, counterReset: true }, { gap: 600, force: 400, afterReconnect: true }]);
    expect(events.map((e) => e.type)).toEqual(['round-started', 'started', 'extended', 'extended']);
    expect(state.round.hits).toBe(3);
  });

  it('the round clock: idle past round_idle_ms ends the round; the last streak is a fumble at last hit + window', () => {
    const { state } = play([{ force: 524 }, { gap: 300, force: 352 }]);
    const last = state.round.lastLocalAt;
    expect(applyTick(state, last + config.round_idle_ms + config.tick_grace_ms, config).events).toEqual([]);
    const out = applyTick(state, last + config.round_idle_ms + config.tick_grace_ms + 1, config);
    expect(out.events.map((e) => e.type)).toEqual(['ended', 'round-ended']);
    expect(out.events[0].run).toMatchObject({ streak: 2, endReason: 'fumble', endedAt: T0 + 300 + 1000 });
    expect(out.events[1].round).toMatchObject({ hits: 2, bestStreak: 2 });
    expect(out.events[1].round.best).toMatchObject({ streak: 2, endReason: 'fumble' });
    expect(out.state).toEqual(idleState());
  });

  it('once the ball\'s link drops the clock waits link_wait_ms longer, until the next hit (a reconnect alone keeps the wait)', () => {
    const { state } = play([{ force: 524 }]);
    const last = state.round.lastLocalAt;
    const down = applyLink(state, { event: 'disconnected' }, config).state;
    expect(down.round.linkDown).toBe(true);
    const past = last + config.round_idle_ms + config.tick_grace_ms + 1;
    expect(applyTick(down, past, config).events).toEqual([]);
    expect(applyTick(down, past + config.link_wait_ms, config).events.map((e) => e.type)).toEqual(['ended', 'round-ended']);
    expect(applyLink(down, { event: 'connected' }, config).state.round.linkDown).toBe(true);
    const hit = applyPunch(down, { at: T0 + 500, mono: null, localAt: T0 + 500, force: 400, counter: null, unseen: 0, seq: 9 }, config).state;
    expect(hit.round.linkDown).toBe(false);
    expect(applyLink(idleState(), { event: 'disconnected' }, config)).toEqual({ state: idleState(), events: [] });
  });

  // 2026-12-18 18:36: every round's save came back 400. A streak that broke
  // stayed the round's best as its un-ended self (no end reason), and the
  // server rejects a run without one.
  it('the round\'s best streak is the ended run, so a broken best streak saves', () => {
    const cfg = resolveReflexBallConfig({});
    let state = idleState();
    const ats = [0, 500, 1000, 1500, 5000, 5400];
    for (const [i, t] of ats.entries()) {
      state = applyPunch(state, { at: T0 + t, mono: null, localAt: T0 + t, force: 400, counter: i + 1, unseen: 0, counterReset: false, afterReconnect: false, seq: i + 1 }, cfg).state;
    }
    expect(state.round.best.streak).toBe(4);
    expect(state.round.best.endReason).toBe('fumble');
    const done = applyTick(state, T0 + 5400 + cfg.round_idle_ms + cfg.tick_grace_ms + 1, cfg).events.find((e) => e.type === 'round-ended').round;
    const record = buildRunRecord({ id: '3accde9e-5c59-4ac1-9b53-7e1107c6fe55', run: done.best, round: done, riderId: 'kid1', config: cfg });
    expect(record.run.end_reason).toBe('fumble');
    expect(validateRunRecord(record)).toBe(true);
  });

  it('the real 2026-12-18 round: 108 hits by the ball\'s count, one round, best streak 17', () => {
    const cfg = resolveReflexBallConfig({});
    let state = idleState();
    const events = [];
    let at = T0;
    for (const [i, [gap, force, unseen, afterReconnect]] of ROUND_2026_12_18.entries()) {
      if (i > 0) {
        // The clock runs between hits; a reconnect means the link was down.
        if (afterReconnect) state = applyLink(state, { event: 'disconnected' }, cfg).state;
        const tick = applyTick(state, at + gap - 1, cfg);
        state = tick.state; events.push(...tick.events);
        at += gap;
      }
      const out = applyPunch(state, { at, mono: null, localAt: at, force, counter: null, unseen, counterReset: false, afterReconnect: !!afterReconnect, seq: i + 1 }, cfg);
      state = out.state; events.push(...out.events);
    }
    expect(events.filter((e) => e.type === 'round-ended')).toEqual([]);
    expect(state.round.hits).toBe(108);
    expect(state.round.bestStreak).toBe(17);
    const end = applyTick(state, at + cfg.round_idle_ms + cfg.tick_grace_ms + 1, cfg).events.find((e) => e.type === 'round-ended');
    expect(end.round).toMatchObject({ hits: 108, bestStreak: 17 });
    expect(end.round.best.streak).toBe(17);
  });

  it('dedupeFrame: a frame seen twice counts once; a backwards seq under one boot is a reset', () => {
    const seen = new Map();
    const f = (seq, bootId = 'b') => ({ bootId, data: { punch: { seq } } });
    expect(dedupeFrame(seen, f(1))).toEqual({ fresh: true, reset: null });
    expect(dedupeFrame(seen, f(1))).toEqual({ fresh: false, reset: null });
    expect(dedupeFrame(seen, f(2))).toEqual({ fresh: true, reset: null });
    expect(dedupeFrame(seen, f(0))).toEqual({ fresh: true, reset: { bootId: 'b', from: 2, to: 0 } });
    expect(dedupeFrame(seen, f(0, 'other'))).toEqual({ fresh: true, reset: null });
    expect(dedupeFrame(seen, { data: { punch: {} } })).toEqual({ fresh: true, reset: null });
  });

  it('a rehearsal of the 2026-12-18 frames counts 108 hits, best streak 17, delivered twice or not', () => {
    const frames = roundFrames({ startAt: T0 });
    expect(frames).toHaveLength(104);
    for (const delivered of [frames, frames.flatMap((x) => [x, x])]) {
      const r = createRehearsal(resolveReflexBallConfig({}));
      delivered.forEach((frame) => r.frame(frame));
      expect(r.finish()).toMatchObject(ROUND_2026_12_18_EXPECT);
    }
  });

  describe('a rehearsal never counts more kindly than the live screen', () => {
    const cfg = resolveReflexBallConfig({});
    let seq = 0;
    /** A punch frame `ms` after T0. */
    const hit = (ms, { force = 400, afterReconnect = false } = {}) => {
      seq += 1;
      return { type: 'ble_punching_ball', bootId: 'b', data: { event: 'punch', punch: { force, receivedAt: new Date(T0 + ms).toISOString(), receivedAtMono: ms, unseen: 0, afterReconnect, seq, checksumOk: true } } };
    };
    /** A link frame as the decoder stamps it, `ms` after T0. */
    const linkAt = (event, ms) => ({ type: 'ble_punching_ball', data: { event, at: new Date(T0 + ms).toISOString() } });
    const rehearse = (frames, c = cfg) => { const r = createRehearsal(c); frames.forEach((f) => r.frame(f)); return r.finish(); };

    it('a reconnect frame 9 s on with no recorded drop ends the round first: the screen heard of no drop yet', () => {
      expect(rehearse([hit(0), hit(9000, { afterReconnect: true })])).toMatchObject({ frames: 2, rounds: 2, hits: 1, assumedDrops: 0 });
      expect(rehearse([hit(0), hit(9000)])).toMatchObject({ frames: 2, rounds: 2, hits: 1, assumedDrops: 0 });
    });

    it('a recorded drop 3 s after the last hit makes the round wait, as live: the reconnect frame 9 s on is the same round', () => {
      expect(rehearse([hit(0), linkAt('disconnected', 3000), linkAt('connected', 8500), hit(9000, { afterReconnect: true })]))
        .toMatchObject({ frames: 2, rounds: 1, hits: 2, assumedDrops: 0 });
    });

    it('a drop is assumed only when the gap could not end the round anyway, and each guess is counted', () => {
      expect(rehearse([hit(0), hit(5000, { afterReconnect: true })])).toMatchObject({ rounds: 1, hits: 2, assumedDrops: 1 });
    });

    it('a recorded drop that comes after the round already ran out rescues nothing', () => {
      expect(rehearse([hit(0), linkAt('disconnected', 7000), hit(9000, { afterReconnect: true })]))
        .toMatchObject({ frames: 2, rounds: 2, hits: 1, assumedDrops: 0 });
    });

    it('a punch just after a round ends is dropped, as the round-over card drops it; the next one starts round two', () => {
      // Round one ends 6.25 s after its last hit (at 500 ms): 6750 ms.
      const out = rehearse([hit(0), hit(500), hit(6750 + OVER_GUARD_MS - 100), hit(9000), hit(9400)]);
      expect(out).toMatchObject({ frames: 5, guardedFrames: 1, rounds: 2, hits: 2 });
      expect(OVER_GUARD_MS).toBe(1000);
    });

    it('frames under the force floor are counted apart', () => {
      expect(rehearse([hit(0), hit(300, { force: 100 }), hit(600)], resolveReflexBallConfig({ force_floor: 280 })))
        .toMatchObject({ frames: 3, lightFrames: 1, hits: 2, rounds: 1 });
    });
  });

  it('stopping ends the streak as stopped and the round with it', () => {
    const { state } = play([{ force: 524 }]);
    const out = stopRun(state, T0 + 10, 'exit');
    expect(out.events[0].run).toMatchObject({ endReason: 'stopped', endDetail: 'exit' });
    expect(out.events[1]).toMatchObject({ type: 'round-ended', round: { hits: 1 } });
    expect(stopRun(idleState(), T0, 'exit').events).toEqual([]);
  });

  it('reads a ble_punching_ball payload into an engine punch; a reset frame carries no lost hits', () => {
    const punch = punchFromPayload({ data: { event: 'punch', punch: { force: 524, hitCounter: 7, receivedAt: new Date(T0).toISOString(), receivedAtMono: 1000, unseen: 0, counterReset: false, afterReconnect: false, seq: 3, checksumOk: true } } }, T0 + 40);
    expect(punch).toMatchObject({ at: T0, mono: 1000, localAt: T0 + 40, force: 524, counter: 7, seq: 3 });
    expect(punchFromPayload({ data: { event: 'punch', punch: { force: 524, hitCounter: 16, counterReset: true, unseen: 15 } } }, T0)).toMatchObject({ unseen: 0, counterReset: true });
    expect(punchFromPayload({ data: { event: 'duplicate', punch: {} } }, T0)).toBeNull();
    expect(punchFromPayload({ data: { event: 'punch', punch: { force: 524, checksumOk: false } } }, T0)).toBeNull();
  });
});

describe('run statistics', () => {
  it('peak force, average force and average gap from the real capture', () => {
    const { state } = play([{ force: 394 }, { gap: 700, force: 293 }, { gap: 700, force: 293 }, { gap: 700, force: 297 }, { gap: 700, force: 404 }, { gap: 700, force: 346 }, { gap: 700, force: 385 }]);
    const stats = computeRunStats(state.run);
    expect(stats).toMatchObject({ streak: 7, received: 7, inferred: 0, peakForce: 404, avgGapMs: 700, durationMs: 4200 });
    expect(stats.avgForce).toBeCloseTo(344.57, 1);
  });
});

describe('anti-cheat', () => {
  const pendulumSteps = (n = 20) => Array.from({ length: n }, (_, i) => ({ gap: i === 0 ? 0 : (i % 2 ? 598 : 602), force: Math.round(600 * 0.97 ** i) }));

  it('an honest combo (irregular gaps, real forces) passes', () => {
    const { state } = play(honestSteps(20));
    const verdict = judgeRun(computeRunStats(state.run), [], config.anti_cheat);
    expect(verdict.judged).toBe(true);
    expect(verdict.signals.rhythm.value).toBeGreaterThan(0.3);
    expect(verdict.signals.rhythm.flagged).toBe(false);
    expect(verdict.signals.force.flagged).toBe(false);
    expect(verdict.suspect).toBe(false);
    expect(verdict.status).toBe('counted');
  });

  it('a pendulum (regular period, smooth decaying force) is suspect but record-only marks nothing', () => {
    const { state } = play(pendulumSteps());
    const stats = computeRunStats(state.run);
    expect(stats.intervalCv).toBeLessThan(0.01);
    expect(stats.forceTrend).toBeLessThan(-0.02);
    const verdict = judgeRun(stats, [], config.anti_cheat);
    expect(verdict.flags).toEqual(['rhythm', 'force']);
    expect(verdict.suspect).toBe(true);
    expect(verdict.status).toBe('counted');
    expect(verdict.mode).toBe('record-only');
    expect(verdict.reasons.length).toBe(2);
  });

  it('with marking on, the pendulum is unverified', () => {
    const { state } = play(pendulumSteps());
    const verdict = judgeRun(computeRunStats(state.run), [], { ...config.anti_cheat, mode: 'mark' });
    expect(verdict.status).toBe('unverified');
  });

  it('one signal alone is not enough (a second check before any mark)', () => {
    // Steady force (real 293s) but irregular gaps: force alone flags.
    const steps = Array.from({ length: 20 }, (_, i) => ({ gap: i === 0 ? 0 : HONEST_GAPS[i - 1], force: 293 }));
    const verdict = judgeRun(computeRunStats(play(steps).state.run), [], { ...config.anti_cheat, mode: 'mark' });
    expect(verdict.flags).toEqual(['force']);
    expect(verdict.status).toBe('counted');
  });

  it('runs under 15 are not judged', () => {
    const verdict = judgeRun(computeRunStats(play(pendulumSteps(14)).state.run), [], { ...config.anti_cheat, mode: 'mark' });
    expect(verdict).toMatchObject({ judged: false, suspect: false, status: 'counted' });
  });

  it('heart rate: a flat HR over a long run is a third signal; a rising one is not', () => {
    const steps = Array.from({ length: 40 }, (_, i) => ({ gap: i === 0 ? 0 : HONEST_GAPS[i % HONEST_GAPS.length] + 300, force: 293 }));
    const stats = computeRunStats(play(steps).state.run);
    expect(stats.durationMs).toBeGreaterThan(20_000);
    const flat = Array.from({ length: 10 }, (_, i) => ({ at: T0 + i * 3000, bpm: 92 + (i % 2) }));
    const rising = Array.from({ length: 10 }, (_, i) => ({ at: T0 + i * 3000, bpm: 110 + i * 3 }));
    const flatVerdict = judgeRun(stats, flat, { ...config.anti_cheat, mode: 'mark' });
    expect(flatVerdict.signals.hr).toMatchObject({ flagged: true });
    expect(flatVerdict.flags).toEqual(['force', 'hr']);
    expect(flatVerdict.status).toBe('unverified');
    const risingVerdict = judgeRun(stats, rising, { ...config.anti_cheat, mode: 'mark' });
    expect(risingVerdict.signals.hr.value).toBeGreaterThanOrEqual(15);
    expect(risingVerdict.status).toBe('counted');
  });

  it('no strap: the HR signal is absent, not failed', () => {
    const verdict = judgeRun(computeRunStats(play(honestSteps(20)).state.run), [], config.anti_cheat);
    expect(verdict.signals.hr).toBeNull();
  });
});

describe('run record', () => {
  const ended = () => {
    const { state } = play([{ force: 524 }, { gap: 900, force: 352, unseen: 1 }, { gap: 300, force: 603 }]);
    return { ...state.run, endedAt: state.run.lastAt + 1000, endReason: 'fumble', endDetail: null };
  };
  const build = (over = {}) => buildRunRecord({
    id: 'rb-1', run: ended(), riderId: 'player-a', selectedBy: 'picker', fitnessSessionId: 's1', equipmentId: 'punching_ball',
    hrSeries: [{ at: T0, bpm: 100 }], config, ...over,
  });

  it('stores every punch as a columnar table, the stats and the verdict', () => {
    const record = build();
    expect(record.schema).toBe(RUN_SCHEMA);
    expect(record.run).toMatchObject({ id: 'rb-1', streak: 4, end_reason: 'fumble', equipment_id: 'punching_ball', fitness_session_id: 's1' });
    expect(record.run.punches.fields).toEqual(['at', 'gap_ms', 'force', 'counter', 'missed', 'seq', 'link_grace_ms', 'link_down_ms']);
    expect(record.run.punches.rows).toHaveLength(3);
    expect(record.run.punches.rows[1]).toEqual([T0 + 900, 900, 352, 9, 1, 2, 0, null]);
    expect(record.run.stats).toMatchObject({ peak_force: 603, inferred: 1, received: 3 });
    expect(record.run.hr.rows).toEqual([[T0, 100]]);
    expect(record.rider).toEqual({ user_id: 'player-a', selected_by: 'picker' });
    expect(record.verification).toMatchObject({ judged: false, status: 'counted' });
    expect(validateRunRecord(record)).toBe(true);
  });

  it('reads back into an engine run with the same stats', () => {
    const record = build();
    expect(computeRunStats(runFromRecord(record))).toEqual(computeRunStats(ended()));
  });

  it('rejects a record whose streak does not match its punches, a bad id or end reason, and guests', () => {
    expect(validateRunRecord({ ...build(), run: { ...build().run, streak: 99 } })).toBe(false);
    expect(validateRunRecord(build({ id: '../x' }))).toBe(false);
    expect(validateRunRecord({ ...build(), run: { ...build().run, end_reason: 'won' } })).toBe(false);
    expect(validateRunRecord(build({ riderId: 'guest' }))).toBe(false);
    expect(validateRunRecord(null)).toBe(false);
  });

  it('rejects a punch whose gap is longer than the window allows for its missed punches', () => {
    const record = build();
    const rows = record.run.punches.rows.map((row) => [...row]);
    rows[1][1] = 2 * record.run.config.streak_window_ms + 1; // missed 1: at most 2 windows
    expect(validateRunRecord({ ...record, run: { ...record.run, punches: { ...record.run.punches, rows } } })).toBe(false);
    rows[1][1] = 2 * record.run.config.streak_window_ms;
    expect(validateRunRecord({ ...record, run: { ...record.run, punches: { ...record.run.punches, rows } } })).toBe(true);
  });

  it('an unverified run is hidden; counted and parent-verified runs show', () => {
    expect(isRunVisible({ verification: { status: 'counted' } })).toBe(true);
    expect(isRunVisible({ verification: { status: 'verified' } })).toBe(true);
    expect(isRunVisible({ verification: { status: 'unverified' } })).toBe(false);
  });

  it('visibility is decided at read time: under mark, a suspect run saved under record-only is hidden until verified; void is always hidden', () => {
    const profiled = { verification: { status: 'counted', suspect: true } };
    expect(isRunVisible(profiled, 'record-only')).toBe(true);
    expect(isRunVisible(profiled)).toBe(true);
    expect(isRunVisible(profiled, 'mark')).toBe(false);
    expect(isRunVisible({ verification: { status: 'verified', suspect: true } }, 'mark')).toBe(true);
    expect(isRunVisible({ verification: { status: 'counted', suspect: false } }, 'mark')).toBe(true);
    expect(isRunVisible({ verification: { status: 'void' } }, 'record-only')).toBe(false);
  });
});

// 2026-12-18 18:38: a rally of 22 counted as 19 and 3. The ball's link dropped
// after the 19th hit and was down 1.1 s; the 20th hit's frame came 2.25 s
// after the 19th, the next punch by the counter, held back by the outage.
describe('a dropped link does not break a rally', () => {
  const cfg = resolveReflexBallConfig({});
  const P = (at, extra = {}) => ({ at: T0 + at, mono: null, localAt: T0 + at, force: 400, counter: null, unseen: 0, counterReset: false, afterReconnect: false, seq: null, ...extra });

  /**
   * The rally fed straight to the engine. `via`: 'punch' (the frame carries
   * the outage), 'link' (only the link events do), 'drop-only' (an old link
   * event for the drop, none for the reconnect), 'none'.
   */
  const liveRally = (via) => {
    let state = idleState();
    const events = [];
    let dropAt = null;
    let upAt = null;
    for (const [kind, ms, force, counter] of RALLY_LINK_DROP_2026_12_18) {
      if (kind === 'drop') {
        dropAt = T0 + ms;
        state = applyLink(state, { event: 'disconnected', ...(via === 'link' || via === 'drop-only' ? { at: dropAt } : {}) }, cfg).state;
        continue;
      }
      if (kind === 'up') {
        upAt = T0 + ms;
        state = applyLink(state, { event: 'connected', ...(via === 'link' ? { at: upAt } : {}) }, cfg).state;
        continue;
      }
      const tick = applyTick(state, T0 + ms - 1, cfg);
      state = tick.state; events.push(...tick.events);
      const stamped = via === 'punch' && dropAt !== null;
      const out = applyPunch(state, P(ms, { force, counter, afterReconnect: dropAt !== null, linkDownAt: stamped ? dropAt : null, linkUpAt: stamped ? upAt : null }), cfg);
      state = out.state; events.push(...out.events);
      dropAt = null;
      upAt = null;
    }
    const end = applyTick(state, state.round.lastLocalAt + cfg.round_idle_ms + cfg.link_wait_ms + cfg.tick_grace_ms + 1, cfg);
    return { events: [...events, ...end.events], round: end.events.find((e) => e.type === 'round-ended').round };
  };

  it('the 18:38 rally stays one rally of 22, whether the drop time comes on the frame or on the link event', () => {
    for (const via of ['punch', 'link']) {
      const { round, events } = liveRally(via);
      expect(round).toMatchObject({ hits: 22, bestStreak: 22, streaks: 1 });
      expect(events.filter((e) => e.type === 'ended')).toHaveLength(1);
      const late = round.best.punches[19];
      // The drop came 1.04 s after the 19th hit: inside the window.
      expect(late).toMatchObject({ counter: 107, gapMs: 2249, linkGraceMs: 1098, linkDownMs: 1041 });
    }
  });

  it('without the outage (an old recording, or a drop with no reconnect time) nothing changes: 19 then 3', () => {
    expect(liveRally('none').round).toMatchObject({ hits: 22, bestStreak: 19, streaks: 2 });
    expect(liveRally('drop-only').round).toMatchObject({ hits: 22, bestStreak: 19, streaks: 2 });
  });

  it('only the outage is forgiven: a drop just after a hit, 1 s down, the next punch 3.5 s on still breaks', () => {
    let { state } = applyPunch(idleState(), P(0), cfg);
    state = applyLink(state, { event: 'disconnected', at: T0 + 100 }, cfg).state;
    state = applyLink(state, { event: 'connected', at: T0 + 1100 }, cfg).state;
    // Allowed: 2 s window + 1 s outage = 3 s.
    expect(applyPunch(state, P(3000, { afterReconnect: true }), cfg).events.map((e) => e.type)).toEqual(['extended']);
    expect(applyPunch(state, P(3500, { afterReconnect: true }), cfg).events.map((e) => e.type)).toEqual(['ended', 'started']);
    expect(applyPunch(state, P(3500, { afterReconnect: true, linkDownAt: T0 + 100, linkUpAt: T0 + 1100 }), cfg).events.map((e) => e.type)).toEqual(['ended', 'started']);
  });

  it('a streak already broken before the drop stays broken: the heard silence before the drop must fit the window', () => {
    // Hits at 0, 0.5 and 1.0 s; 3.5 s of heard silence; the link drops at
    // 4.5 s and is back at 6.5 s; a frame at 7.0 s with one lost hit.
    let state = idleState();
    for (const ms of [0, 500, 1000]) state = applyPunch(state, P(ms), cfg).state;
    state = applyLink(state, { event: 'disconnected', at: T0 + 4500 }, cfg).state;
    state = applyLink(state, { event: 'connected', at: T0 + 6500 }, cfg).state;
    expect(applyPunch(state, P(7000, { afterReconnect: true, unseen: 1 }), cfg).events.map((e) => e.type)).toEqual(['ended', 'started']);
    expect(applyPunch(state, P(7000, { afterReconnect: true, unseen: 1, linkDownAt: T0 + 4500, linkUpAt: T0 + 6500 }), cfg).events.map((e) => e.type)).toEqual(['ended', 'started']);
    // The same outage starting within the window is bridged.
    let near = idleState();
    for (const ms of [0, 500, 1000]) near = applyPunch(near, P(ms), cfg).state;
    const out = applyPunch(near, P(4000, { afterReconnect: true, linkDownAt: T0 + 2500, linkUpAt: T0 + 3500 }), cfg);
    expect(out.events.map((e) => e.type)).toEqual(['extended']);
    expect(out.state.run.punches[3]).toMatchObject({ gapMs: 3000, linkGraceMs: 1000, linkDownMs: 1500 });
  });

  it('a long outage is forgiven at most LINK_GRACE_MAX_MS', () => {
    expect(LINK_GRACE_MAX_MS).toBe(3000);
    const start = applyPunch(idleState(), P(0), cfg).state;
    const at = (ms) => applyPunch(start, P(ms, { afterReconnect: true, linkDownAt: T0 + 100, linkUpAt: T0 + 4600 }), cfg);
    expect(at(cfg.streak_window_ms + LINK_GRACE_MAX_MS).state.run.punches[1].linkGraceMs).toBe(LINK_GRACE_MAX_MS);
    expect(at(cfg.streak_window_ms + LINK_GRACE_MAX_MS + 1).events.map((e) => e.type)).toEqual(['ended', 'started']);
  });

  it('a drop before the last hit grants nothing, nor one on a frame not marked after a reconnect', () => {
    let { state } = applyPunch(idleState(), P(0), cfg);
    state = applyLink(state, { event: 'disconnected', at: T0 + 200 }, cfg).state;
    state = applyLink(state, { event: 'connected', at: T0 + 400 }, cfg).state;
    state = applyPunch(state, P(500, { afterReconnect: true, linkDownAt: T0 + 200, linkUpAt: T0 + 400 }), cfg).state;
    // The link dropped before the hit at 500: the next gap is judged as usual.
    expect(applyPunch(state, P(2600, { afterReconnect: true, linkDownAt: T0 + 200, linkUpAt: T0 + 400 }), cfg).events.map((e) => e.type)).toEqual(['ended', 'started']);
    const fresh = applyPunch(idleState(), P(0), cfg).state;
    expect(applyPunch(fresh, P(2600, { linkDownAt: T0 + 100, linkUpAt: T0 + 1000 }), cfg).events.map((e) => e.type)).toEqual(['ended', 'started']);
  });

  it('the frame\'s disconnectedAt and reconnectedAt reach the engine; an old frame has neither', () => {
    const msg = (extra) => ({ data: { event: 'punch', punch: { force: 400, receivedAt: new Date(T0 + 2000).toISOString(), afterReconnect: true, ...extra } } });
    expect(punchFromPayload(msg({ disconnectedAt: new Date(T0 + 900).toISOString(), reconnectedAt: new Date(T0 + 1800).toISOString() }), T0))
      .toMatchObject({ linkDownAt: T0 + 900, linkUpAt: T0 + 1800 });
    expect(punchFromPayload(msg({}), T0)).toMatchObject({ linkDownAt: null, linkUpAt: null });
  });

  it('the rally\'s record saves, with the grace it was given; more grace than that, or past the cap, is refused', () => {
    const { round } = liveRally('punch');
    const record = buildRunRecord({ id: 'rb-drop', run: round.best, round, riderId: 'player-a', config: cfg });
    expect(record.run.punches.fields).toContain('link_grace_ms');
    expect(validateRunRecord(record)).toBe(true);
    const graceAt = record.run.punches.fields.indexOf('link_grace_ms');
    const gapAt = record.run.punches.fields.indexOf('gap_ms');
    const withRows = (edit) => {
      const rows = record.run.punches.rows.map((row) => [...row]);
      edit(rows);
      return { ...record, run: { ...record.run, punches: { ...record.run.punches, rows } } };
    };
    // Without its grace the late hit's gap is too long.
    expect(validateRunRecord(withRows((rows) => { rows[19][graceAt] = 0; }))).toBe(false);
    // Grace past the cap, or longer than the gap itself, is never granted.
    expect(validateRunRecord(withRows((rows) => { rows[19][gapAt] = 5100; rows[19][graceAt] = 3100; }))).toBe(false);
    expect(validateRunRecord(withRows((rows) => { rows[19][gapAt] = 1500; rows[19][graceAt] = 1600; }))).toBe(false);
    expect(validateRunRecord(withRows((rows) => { rows[19][graceAt] = -5; }))).toBe(false);
    // Grace needs the drop's offset from the previous hit, within the window and leaving room in the gap.
    const downAt = record.run.punches.fields.indexOf('link_down_ms');
    expect(record.run.punches.rows[19][downAt]).toBe(1041);
    expect(validateRunRecord(withRows((rows) => { rows[19][downAt] = null; }))).toBe(false);
    expect(validateRunRecord(withRows((rows) => { rows[19][downAt] = cfg.streak_window_ms + 1; }))).toBe(false);
    expect(validateRunRecord(withRows((rows) => { rows[19][downAt] = 1200; }))).toBe(false); // 1200 + 1098 > 2249
    const without = record.run.punches.fields.map((f, i) => (f === 'link_down_ms' ? -1 : i)).filter((i) => i >= 0);
    expect(validateRunRecord({ ...record, run: { ...record.run, punches: { fields: without.map((i) => record.run.punches.fields[i]), rows: record.run.punches.rows.map((row) => without.map((i) => row[i])) } } })).toBe(false);
  });

  it('a record saved before the link columns (6 or 7 of them) still validates', () => {
    const { state } = play([{ force: 524 }, { gap: 900, force: 352, unseen: 1 }, { gap: 300, force: 603 }]);
    const record = buildRunRecord({ id: 'rb-old', run: { ...state.run, endedAt: state.run.lastAt + 1000, endReason: 'fumble' }, riderId: 'player-a', config });
    const drop = (names) => {
      const keep = record.run.punches.fields.map((f, i) => (names.includes(f) ? -1 : i)).filter((i) => i >= 0);
      return { ...record, run: { ...record.run, punches: { fields: keep.map((i) => record.run.punches.fields[i]), rows: record.run.punches.rows.map((row) => keep.map((i) => row[i])) } } };
    };
    const six = drop(['link_grace_ms', 'link_down_ms']);
    expect(six.run.punches.fields).toEqual(['at', 'gap_ms', 'force', 'counter', 'missed', 'seq']);
    expect(validateRunRecord(six)).toBe(true);
    expect(validateRunRecord(drop(['link_down_ms']))).toBe(true);
  });

  it('a rehearsal counts the rally as live does, whichever way the drop time arrives, and never more kindly', () => {
    const rehearse = (opts) => { const r = createRehearsal(cfg); rallyFrames({ startAt: T0, ...opts }).forEach((f) => r.frame(f)); return r.finish(); };
    expect(rehearse({ linkFrames: true, stampDrop: true })).toMatchObject({ ...RALLY_LINK_DROP_EXPECT, frames: 22 });
    expect(rehearse({ linkFrames: false, stampDrop: true })).toMatchObject(RALLY_LINK_DROP_EXPECT);
    expect(rehearse({ linkFrames: true, stampDrop: false })).toMatchObject(RALLY_LINK_DROP_EXPECT);
    // No outage known at all: as live without one, 19 then 3.
    expect(rehearse({ linkFrames: false, stampDrop: false })).toMatchObject({ hits: 22, bestStreak: 19, rounds: 1 });
  });
});

describe('the round\'s marks (the punch timeline)', () => {
  it('keeps every heard hit with its streak and the hits lost before it, adding up to the round', () => {
    const config = resolveReflexBallConfig({});
    let state = idleState();
    for (const frame of roundFrames({ startAt: Date.parse('2026-12-18T16:00:00Z') })) {
      const punch = punchFromPayload(frame, Date.parse(frame.data?.punch?.receivedAt));
      if (punch) state = applyPunch(state, punch, config).state;
    }
    const { round } = state;
    expect(round.marks.reduce((n, m) => n + 1 + m.unseen, 0)).toBe(round.hits);
    expect(new Set(round.marks.map((m) => m.streak)).size).toBe(round.streaks);
    expect(Math.max(...round.marks.map((m) => m.force))).toBe(round.peakForce);
  });
});
