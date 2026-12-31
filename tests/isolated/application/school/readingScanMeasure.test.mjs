/**
 * How long a card scan took to become a picture somebody can see.
 *
 * A page's acknowledgement does not prove the panel is lit: on 2026-12-30 a
 * launch card was acknowledged while the display was reporting "on", and the
 * display went off five seconds later. Another scan was painted minutes after
 * it was read. Neither raised anything.
 */
import { describe, it, expect } from 'vitest';
import { ReadingSessionService } from '../../../../__app_modules/learning/school/server/application/ReadingSessionService.mjs';
import { makeReadingSessionHandler } from '../../../../__app_modules/learning/school/server/application/workflows/LearnerCardActions.mjs';
import { makeReadingScanMeasure } from '../../../../__app_modules/learning/school/server/application/workflows/MeasureReadingScan.mjs';

const silent = { warn() {}, info() {}, error() {}, debug() {} };
const LOCATION = 'reader-a';
const TARGET = 'screen-a';
const ON = { on: true, state: 'on', source: 'sensor' };
const OFF = { on: false, state: 'off', source: 'sensor' };
const UNREADABLE = { on: false, state: 'error', source: 'sensor' };
const NO_SENSOR = { on: false, state: 'unknown', source: 'none' };

/** The real session service and card handler on a virtual clock. `ackAt` is when the page paints, ms after arrival. */
function rig({ readings = [ON], ackAt = 6_000, during = {}, wakeMs = 0, displayPower } = {}) {
  const start = 1_800_000_000_000;
  const state = { now: start };
  const clock = () => new Date(state.now);
  const events = [];
  const alerts = [];
  const logger = {
    ...silent,
    info: (event, data) => events.push({ level: 'info', event, ...data }),
    warn: (event, data) => events.push({ level: 'warn', event, ...data }),
  };
  let sessions;
  const ackDue = () => ackAt !== null && state.now - start >= ackAt;
  const scheduler = {
    every: () => () => {},
    wait: async () => {},
    // The page's ACK lands inside this wait, or the deadline passes.
    withDeadline: async (work, { milliseconds }) => {
      await Promise.resolve();
      const deadline = state.now + milliseconds;
      if (ackAt !== null && start + ackAt <= deadline) {
        state.now = Math.max(state.now, start + ackAt);
        const pending = sessions.current(LOCATION)?.pendingPresentation;
        if (pending && ackDue()) { sessions.acknowledge(LOCATION, pending); return work; }
      }
      state.now = deadline;
      throw new Error('deadline');
    },
  };
  sessions = new ReadingSessionService({ realtime: { readingRoomChanged() {} }, clock, logger: silent, scheduler });
  let reads = 0;
  const alertAdult = async (args) => { alerts.push(args); };
  const measureScan = makeReadingScanMeasure({
    displayPower: displayPower === undefined
      ? { isDisplayOn: async () => { const value = readings[Math.min(reads, readings.length - 1)]; reads += 1; if (value instanceof Error) throw value; return value; } }
      : displayPower,
    wait: async (ms) => { state.now += ms; during.confirm?.(sessions); },
    alertAdult, clock, logger,
  });
  const handler = makeReadingSessionHandler({
    sessions, clock, logger: silent, isPlaying: () => false, alertAdult, measureScan,
    wakeScreen: async () => { state.now += wakeMs; return { ok: true }; },
  });
  const settle = async () => { for (let i = 0; i < 400; i += 1) await Promise.resolve(); };
  return {
    start, state, sessions, alerts, clock, handler,
    results: () => events.filter((entry) => entry.event === 'school.reading.scan-result'),
    card: async (over = {}) => {
      const answer = await handler({ learnerId: 'learner-a', location: LOCATION, target: TARGET, ...over });
      await settle();
      return answer;
    },
  };
}

describe('one result per card scan', () => {
  it('visible: painted in time on a display that stays on', async () => {
    const r = rig({ readings: [ON, ON] });
    await r.card({ scan: { at: r.start - 1_000, source: 'reader' } });
    expect(r.results()).toEqual([expect.objectContaining({
      level: 'info', outcome: 'visible', location: LOCATION, target: TARGET,
      timeSource: 'reader', arrivalMs: 1_000, acknowledgedMs: 7_000, visibleMs: 7_000, display: ['on', 'on', 'on'],
    })]);
    expect(r.alerts).toEqual([]);
  });

  it('says so when only the arrival time is known', async () => {
    const r = rig({ readings: [ON, ON] });
    await r.card();
    expect(r.results()).toEqual([expect.objectContaining({ outcome: 'visible', timeSource: 'arrival', arrivalMs: 0, visibleMs: 6_000 })]);
  });

  it('late: a scan held for 51 s counts from when the reader saw it, and alerts', async () => {
    const r = rig({ readings: [ON, ON] });
    await r.card({ scan: { at: r.start - 51_000, source: 'reader' } });
    expect(r.results()).toEqual([expect.objectContaining({ level: 'warn', outcome: 'late', arrivalMs: 51_000, visibleMs: 57_000 })]);
    expect(r.alerts).toEqual([expect.objectContaining({ reason: 'late', elapsedMs: 57_000, target: TARGET, learnerId: 'learner-a' })]);
  });

  it('exactly 15 s is not late', async () => {
    const r = rig({ readings: [ON, ON], ackAt: 15_000 });
    await r.card();
    expect(r.results()).toEqual([expect.objectContaining({ outcome: 'visible', visibleMs: 15_000 })]);
  });

  it('dark: every reading says off', async () => {
    const r = rig({ readings: [OFF, OFF] });
    await r.card();
    expect(r.results()).toEqual([expect.objectContaining({ level: 'warn', outcome: 'dark', visibleMs: null, display: ['off', 'off', 'off'] })]);
    expect(r.alerts).toEqual([expect.objectContaining({ reason: 'dark' })]);
  });

  it('dark: a display that goes off just after the page acknowledged', async () => {
    const r = rig({ readings: [ON, OFF, OFF] });
    await r.card();
    expect(r.results()).toEqual([expect.objectContaining({ outcome: 'dark', display: ['on', 'off', 'off', 'off'] })]);
    expect(r.alerts).toHaveLength(1);
  });

  it('one wrong "off" reading raises nothing', async () => {
    const r = rig({ readings: [ON, OFF, ON, ON] });
    await r.card();
    expect(r.results()).toEqual([expect.objectContaining({ level: 'info', outcome: 'visible', visibleMs: 6_000 })]);
    expect(r.alerts).toEqual([]);
  });

  it('a display that never settles is unknown', async () => {
    const r = rig({ readings: [ON, OFF, ON, OFF, ON, OFF, ON, OFF] });
    await r.card();
    expect(r.results()).toEqual([expect.objectContaining({ level: 'info', outcome: 'unknown', reason: 'display-unsteady' })]);
    expect(r.alerts).toEqual([]);
  });

  it('a display that comes on after the page: the gap between readings never makes it late', async () => {
    const r = rig({ readings: [OFF, OFF, ON] });
    await r.card();
    // Off at 6 s and 11 s, seen on at 16 s: it may have been on in time.
    expect(r.results()).toEqual([expect.objectContaining({ outcome: 'visible', acknowledgedMs: 6_000, darkUntilMs: 11_000, visibleMs: 16_000 })]);
    const slow = rig({ readings: [OFF, OFF, ON], ackAt: 12_000 });
    await slow.card();
    expect(slow.results()).toEqual([expect.objectContaining({ outcome: 'late', darkUntilMs: 17_000, visibleMs: 22_000 })]);
  });

  it('never: the page did not acknowledge, and the existing alert is the only one', async () => {
    const r = rig({ ackAt: null });
    await r.card();
    expect(r.results()).toEqual([expect.objectContaining({ level: 'warn', outcome: 'never', acknowledgedMs: null, visibleMs: null })]);
    expect(r.alerts).toHaveLength(1);
    expect(r.sessions.current(LOCATION)).toBeNull();
  });

  it.each([
    ['no sensor', { readings: [NO_SENSOR] }],
    ['a sensor that cannot be read', { readings: [UNREADABLE] }],
    ['a reading that throws', { readings: [new Error('unreachable')] }],
    ['no power check at all', { displayPower: null }],
  ])('unknown, logged and not alerted: %s', async (_name, options) => {
    const r = rig({ ackAt: 40_000, ...options });
    await r.card();
    expect(r.results()).toEqual([expect.objectContaining({ level: 'info', outcome: 'unknown', reason: 'display-unreadable', acknowledgedMs: 40_000, visibleMs: null })]);
    expect(r.alerts).toEqual([]);
  });
});

describe('what is not a failure', () => {
  it('a person closing the session, which turns the display off', async () => {
    const seen = rig({ readings: [ON, OFF], during: { confirm: (sessions) => sessions.close(LOCATION) } });
    await seen.card();
    expect(seen.results()).toEqual([expect.objectContaining({ level: 'info', outcome: 'visible', display: ['on'] })]);
    const unseen = rig({ readings: [OFF, OFF], during: { confirm: (sessions) => sessions.close(LOCATION) } });
    await unseen.card();
    expect(unseen.results()).toEqual([expect.objectContaining({ level: 'info', outcome: 'unknown', reason: 'session-ended' })]);
    expect([...seen.alerts, ...unseen.alerts]).toEqual([]);
  });

  it('a session closed before the page painted it', async () => {
    const r = rig({ ackAt: null });
    const answered = r.handler({ learnerId: 'learner-a', location: LOCATION, target: TARGET });
    await answered;
    r.sessions.close(LOCATION);
    for (let i = 0; i < 400; i += 1) await Promise.resolve();
    expect(r.results()).toEqual([expect.objectContaining({ level: 'info', outcome: 'closed' })]);
    expect(r.alerts).toEqual([]);
  });

  it('a session the server restored: its card is activity, not a new scan', async () => {
    const r = rig();
    r.sessions.open({ location: LOCATION, learnerId: 'learner-a', target: TARGET });
    await r.card({ scan: { at: r.start - 60_000, source: 'reader' } });
    expect(r.results()).toEqual([]);
    expect(r.alerts).toEqual([]);
  });

  it('a reservation made from another room: nobody scanned a card', async () => {
    const r = rig({ readings: [OFF, OFF] });
    await r.card({ origin: 'handoff', holdMs: 60_000 });
    expect(r.results()).toEqual([]);
    expect(r.alerts).toEqual([]);
  });
});

it('another learner\'s card at an open session is measured too', async () => {
  const r = rig({ readings: [OFF, OFF] });
  r.sessions.open({ location: LOCATION, learnerId: 'learner-b', target: TARGET });
  await r.card();
  expect(r.results()).toEqual([expect.objectContaining({ outcome: 'dark', learnerId: 'learner-a' })]);
});
