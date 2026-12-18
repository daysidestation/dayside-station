import { describe, it, expect } from 'vitest';
import {
  REFLEX_BALL_DEFAULTS, resolveReflexBallConfig, idleState, applyPunch, applyTick, applyLink, stopRun,
  computeRunStats, judgeRun, punchFromPayload, buildRunRecord, runFromRecord, validateRunRecord, isRunVisible, RUN_SCHEMA,
} from './reflexBall.mjs';

// Real forces from the two captures in the sensor work (decoder fixtures):
// counters 7..11 and the 76 -> 16 restart run.
const REAL_FORCES = [524, 352, 279, 327, 603, 394, 293, 293, 297, 404, 346, 385];
// Measured rapid fire is 0.14-0.5 s apart (spec): irregular, combos and resets.
const HONEST_GAPS = [450, 140, 220, 500, 180, 310, 160, 420, 260, 140, 380, 200, 470, 150, 330, 240, 190, 410, 280];

// The rule tests below are written against a 1000 ms window and a skip limit
// of 2; the defaults are tested on their own.
const config = resolveReflexBallConfig({ streak_window_ms: 1000, max_missed_frames: 2, resume_wait_ms: 3000 });
const T0 = 1_766_000_000_000;

/** Feed punches (gap before each, force, counter step) through the engine; return final state and all events. */
function play(steps, cfg = config) {
  let state = idleState();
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
  // 2026-12-18: thirty real punches from an adult were 270-2117 ms apart, and
  // the ball's counter showed up to 4 frames lost around each link drop.
  it('defaults: 2000 ms window, 5 lost frames, 6 s to wait for the ball, 280 raw floor, record-only anti-cheat over runs of 15', () => {
    expect(REFLEX_BALL_DEFAULTS.streak_window_ms).toBe(2000);
    expect(REFLEX_BALL_DEFAULTS.max_missed_frames).toBe(5);
    expect(REFLEX_BALL_DEFAULTS.resume_wait_ms).toBe(6000);
    expect(REFLEX_BALL_DEFAULTS.force_floor).toBe(280);
    expect(REFLEX_BALL_DEFAULTS.anti_cheat.mode).toBe('record-only');
    expect(REFLEX_BALL_DEFAULTS.anti_cheat.min_streak).toBe(15);
  });
  it('merges household values and drops nonsense', () => {
    const cfg = resolveReflexBallConfig({ streak_window_ms: 800, force_floor: 'x', anti_cheat: { mode: 'mark', interval_cv_min: 0.2 } });
    expect(cfg.streak_window_ms).toBe(800);
    expect(cfg.force_floor).toBe(280);
    expect(cfg.anti_cheat).toMatchObject({ mode: 'mark', interval_cv_min: 0.2, min_streak: 15 });
    expect(resolveReflexBallConfig({ anti_cheat: { mode: 'loud' } }).anti_cheat.mode).toBe('record-only');
  });
});

describe('streak engine', () => {
  it('the first punch starts a run and nothing needs pressing', () => {
    const { state, events } = play([{ force: 524 }]);
    expect(state.run.streak).toBe(1);
    expect(events.map((e) => e.type)).toEqual(['started']);
  });

  it('a punch within the window extends the run (real capture, 0.45 s apart)', () => {
    const { state } = play([{ force: 524 }, { gap: 450, force: 352 }, { gap: 140, force: 327 }]);
    expect(state.run.streak).toBe(3);
    expect(state.run.punches.map((p) => p.gapMs)).toEqual([null, 450, 140]);
  });

  it('a frame under the force floor is not a punch: the real 279 neither counts nor ends the run', () => {
    const { state, events } = play([{ force: 524 }, { gap: 300, force: 279 }, { gap: 300, force: 603 }]);
    expect(events.map((e) => e.type)).toEqual(['started', 'light', 'extended']);
    expect(state.run.streak).toBe(2);
    expect(state.run.punches[1].gapMs).toBe(600);
  });

  it('a pause longer than the window ends the run as a fumble, and that punch starts the next', () => {
    const { state, events } = play([{ force: 524 }, { gap: 400, force: 352 }, { gap: 1001, force: 603 }]);
    const ended = events.find((e) => e.type === 'ended');
    expect(ended.run).toMatchObject({ streak: 2, endReason: 'fumble' });
    expect(ended.run.endedAt).toBe(T0 + 400 + 1000);
    expect(state.run.streak).toBe(1);
  });

  it('exactly the window still counts', () => {
    expect(play([{ force: 524 }, { gap: 1000, force: 352 }]).state.run.streak).toBe(2);
  });

  it('a counter skip of 1-2 counts the missed punches when the time fits', () => {
    const one = play([{ force: 524 }, { gap: 900, force: 352, unseen: 1 }]);
    expect(one.state.run.streak).toBe(3);
    expect(one.state.run.punches[1]).toMatchObject({ missed: 1, gapMs: 900 });
    const two = play([{ force: 524 }, { gap: 2900, force: 352, unseen: 2 }]);
    expect(two.state.run.streak).toBe(4);
    expect(two.state.run.inferred).toBe(2);
  });

  it('a skip of 1 whose time does not fit (window x 2) is a fumble', () => {
    const { events } = play([{ force: 524 }, { gap: 2001, force: 352, unseen: 1 }]);
    expect(events.find((e) => e.type === 'ended').run.endReason).toBe('fumble');
  });

  it('a larger skip ends the run as interrupted (never a fumble against the player)', () => {
    const { state, events } = play([{ force: 524 }, { gap: 300, force: 352 }, { gap: 300, force: 400, unseen: 3 }]);
    const ended = events.find((e) => e.type === 'ended');
    expect(ended.run).toMatchObject({ streak: 2, endReason: 'interrupted', endDetail: 'missed-frames' });
    expect(state.run.streak).toBe(1);
  });

  it('a ball counter reset mid-run (the real 76 -> 16 restart) interrupts the run', () => {
    const { events } = play([{ force: 500 }, { gap: 700, force: 394, counterReset: true }]);
    expect(events.find((e) => e.type === 'ended').run).toMatchObject({ endReason: 'interrupted', endDetail: 'counter-reset' });
  });

  it('a reset now carries hitCounter-1 as unseen: still interrupted, and the next run starts at 1', () => {
    const { state, events } = play([{ force: 500 }, { gap: 300, force: 394, counterReset: true, unseen: 15 }]);
    expect(events.find((e) => e.type === 'ended').run).toMatchObject({ streak: 1, endReason: 'interrupted', endDetail: 'counter-reset' });
    expect(state.run.streak).toBe(1);
  });

  // The ball drops its link every 7-16 s even mid-combo, and the radio loses
  // the frames around it; its counter says how many punches landed. A drop
  // decides nothing: the next frame's counter and timing do.
  it('the ball dropping its link mid-run does not end the run', () => {
    const { state } = play([{ force: 524 }, { gap: 300, force: 352 }]);
    const out = applyLink(state, { event: 'disconnected', at: T0 + 500 }, config);
    expect(out.events).toEqual([]);
    expect(out.state.run.streak).toBe(2);
    expect(applyLink(idleState(), { event: 'disconnected' }, config).events).toEqual([]);
  });

  it('a punch after a reconnect extends the run and counts the punches the counter says were lost', () => {
    const { state, events } = play([{ force: 500 }, { gap: 600, force: 400 }, { gap: 2400, force: 394, afterReconnect: true, unseen: 2 }]);
    expect(events.map((e) => e.type)).toEqual(['started', 'extended', 'extended']);
    expect(state.run).toMatchObject({ streak: 5, inferred: 2 });
  });

  it('a late punch flagged reset or reconnect is a fumble: the gap is judged first', () => {
    const late = play([{ force: 500 }, { gap: 300, force: 400 }, { gap: 1800, force: 394, counterReset: true }]);
    expect(late.events.find((e) => e.type === 'ended').run).toMatchObject({ streak: 2, endReason: 'fumble' });
    const lateReconnect = play([{ force: 500 }, { gap: 2500, force: 394, afterReconnect: true }]);
    expect(lateReconnect.events.find((e) => e.type === 'ended').run).toMatchObject({ streak: 1, endReason: 'fumble' });
    // In time, the reset still interrupts.
    const inTime = play([{ force: 500 }, { gap: 700, force: 394, counterReset: true }]);
    expect(inTime.events.find((e) => e.type === 'ended').run).toMatchObject({ endReason: 'interrupted', endDetail: 'counter-reset' });
  });

  it('the clock waits for the ball to come back (resume_wait_ms), then ends the run as a fumble at last punch + window', () => {
    const { state } = play([{ force: 524 }, { gap: 300, force: 352 }]);
    const last = state.run.lastLocalAt;
    // Past the window, a frame with lost punches could still extend the run.
    expect(applyTick(state, last + config.streak_window_ms + config.tick_grace_ms + 1, config).events).toEqual([]);
    expect(applyTick(state, last + config.resume_wait_ms + config.tick_grace_ms, config).events).toEqual([]);
    const out = applyTick(state, last + config.resume_wait_ms + config.tick_grace_ms + 1, config);
    expect(out.events[0].run).toMatchObject({ streak: 2, endReason: 'fumble' });
    expect(out.events[0].run.endedAt).toBe(T0 + 300 + 1000);
  });

  it('the clock never waits past what the skip limit could still extend', () => {
    const tight = resolveReflexBallConfig({ streak_window_ms: 1000, max_missed_frames: 0, resume_wait_ms: 6000 });
    const { state } = play([{ force: 524 }], tight);
    const last = state.run.lastLocalAt;
    expect(applyTick(state, last + 1000 + tight.tick_grace_ms + 1, tight).events[0].run.endReason).toBe('fumble');
  });

  // The 2026-12-18 capture (counter 14 -> 38, link drops around 21 -> 23 and
  // 27 -> 32). Under the old rules the best run was 3.
  it('the real capture: real pauses end runs, a link drop does not, lost punches count', () => {
    const cfg = resolveReflexBallConfig({});
    // [ms since the previous frame, force, counter step - 1 (lost frames), after a reconnect]
    const capture = [
      [0, 649, 0], [630, 329, 0], [2117, 678, 0], [1125, 329, 0], [1035, 433, 0], [270, 490, 0], [855, 595, 0], [1350, 465, 0],
      [8010, 318, 1, true], [810, 294, 0], [1215, 314, 0], [540, 345, 0], [1125, 296, 0],
      [3240, 346, 4, true], [675, 332, 0], [496, 280, 0], [1530, 425, 0], [899, 352, 0], [855, 350, 0], [585, 557, 0],
    ];
    const steps = capture.map(([gap, force, unseen, afterReconnect]) => ({ gap, force, unseen, afterReconnect: !!afterReconnect }));
    const { state, events } = play(steps, cfg);
    // Two real pauses end runs: 2117 ms (> 2000) and 8 s with one lost frame.
    expect(events.filter((e) => e.type === 'ended').map((e) => e.run.streak)).toEqual([2, 6]);
    // Across the link drop (27 -> 32), the four lost punches count: 11 frames + 4 = 16.
    expect(state.run).toMatchObject({ streak: 16, inferred: 4 });
  });

  it('stopping ends the run as stopped', () => {
    const { state } = play([{ force: 524 }]);
    expect(stopRun(state, T0 + 10, 'exit').events[0].run).toMatchObject({ endReason: 'stopped', endDetail: 'exit' });
    expect(stopRun(idleState(), T0, 'exit').events).toEqual([]);
  });

  it('reads a ble_punching_ball payload into an engine punch', () => {
    const punch = punchFromPayload({ data: { event: 'punch', punch: { force: 524, hitCounter: 7, receivedAt: new Date(T0).toISOString(), receivedAtMono: 1000, unseen: 0, counterReset: false, afterReconnect: false, seq: 3, checksumOk: true } } }, T0 + 40);
    expect(punch).toMatchObject({ at: T0, mono: 1000, localAt: T0 + 40, force: 524, counter: 7, seq: 3 });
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
    expect(record.run.punches.fields).toEqual(['at', 'gap_ms', 'force', 'counter', 'missed', 'seq']);
    expect(record.run.punches.rows).toHaveLength(3);
    expect(record.run.punches.rows[1]).toEqual([T0 + 900, 900, 352, 9, 1, 2]);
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
