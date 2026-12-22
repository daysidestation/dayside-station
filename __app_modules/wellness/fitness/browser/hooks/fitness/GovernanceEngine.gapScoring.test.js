import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GovernanceEngine, zoneEvidenceStatus } from './GovernanceEngine.js';
import { buildSessionSummary, createRingProfiler } from './buildSessionSummary.js';
import { FitnessTreasureBox } from './TreasureBox.js';

const { logger, unexpected } = vi.hoisted(() => {
  const unexpected = vi.fn(() => { throw new Error('Unexpected I/O'); });
  for (const key of ['fetch', 'WebSocket', 'Audio', 'AudioContext']) vi.stubGlobal(key, unexpected);
  if (globalThis.HTMLMediaElement) vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(unexpected);
  const logger = { sampled: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() };
  return { logger, unexpected };
});
vi.mock('../../../../../../frontend/src/lib/logging/Logger.js', () => ({ default: () => logger }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ now: 100000 });
});
afterEach(() => {
  const pending = vi.getTimerCount();
  vi.useRealTimers();
  expect(pending).toBe(0);
  expect(unexpected).not.toHaveBeenCalled();
});

it('missing subject', () => {
  const roster = {
    participants: ['a', 'b', 'c', 'guest'], guestIds: ['guest'], totalCount: 4,
    zoneMap: { a: 'active', b: 'active', c: 'active' }
  };
  const session = { transportCollectionHeld: false, getActiveParticipantState: () => roster };
  const engine = new GovernanceEngine(session);
  engine.configure({
    governed_labels: ['cardio'],
    policies: { default: { base_requirement: [{ active: 'all' }] } }
  });
  engine.setMedia({ id: 'v1', type: 'episode', labels: ['cardio'] });
  const evaluate = (zoneMap, stepping = false) => {
    roster.zoneMap = zoneMap;
    engine.evaluate({
      zoneRankMap: { cool: 0, active: 1 }, zoneInfoMap: { active: { id: 'active', name: 'Active' } },
      equipmentRiderMap: { mat: 'c' }, activityMetricMap: { mat: { online: true, active: stepping } }
    });
    return engine.state.requirements[0];
  };
  expect(evaluate(roster.zoneMap).satisfied).toBe(true);
  const empty = Object.freeze({});
  for (let i = 0; i < 9; i++) {
    expect(evaluate(empty)).toMatchObject({ missingUsers: ['a', 'b', 'c'], actualCount: 0 });
    vi.setSystemTime(Date.now() + 7500);
  }
  session.transportCollectionHeld = true;
  evaluate(empty);
  session.transportCollectionHeld = false;
  expect(evaluate(empty, true)).toMatchObject({ missingUsers: ['a', 'b'], metUsers: ['c'] });
  expect(evaluate({ a: 'active', b: 'active', c: 'cool' }).satisfied).toBe(false);
  expect(evaluate({ a: 'active', b: 'active' }, true).satisfied).toBe(true);
  engine.destroy();
  const summaries = logger.info.mock.calls.filter(([event]) => event === 'participant.zone.misses').map(([, data]) => data);
  expect(summaries.map(s => s.count)).toEqual([8, 8, 8, 1, 2, 2]);
  expect(summaries.map(s => s.key)).toEqual(['a', 'b', 'c', 'c', 'a', 'b']);
  expect(zoneEvidenceStatus('a', {}, new Set(), true)).toBe('stalled');
  expect(zoneEvidenceStatus('a', {}, new Set(['a']), false)).toBe('activity');
});

it('score reconciliation', () => {
  const box = new FitnessTreasureBox({ startTime: Date.now(), timebase: {} });
  box.configure({ ringTimeUnitMs: 5000, zones: [
    { id: 'cool', min: 0, color: 'blue', rings: 0 },
    { id: 'active', min: 100, color: 'green', rings: 1 },
    { id: 'warm', min: 130, color: 'yellow', rings: 2 },
    { id: 'hot', min: 150, color: 'orange', rings: 3 },
    { id: 'fire', min: 170, color: 'red', rings: 4 },
  ] });
  const participants = { a: {}, b: {}, c: {} };
  const series = { 'a:rings': [], 'b:rings': [], 'c:rings': [], 'c:hr': [], 'c:zone': [] };
  let tick = 0;
  const interval = (samples) => {
    for (const [id, hr] of Object.entries(samples)) box.recordUserHeartRate(id, hr);
    vi.advanceTimersByTime(5000);
    box.processTick(++tick, new Set(Object.keys(samples)));
    for (const [id, rings] of box.getPerUserTotals()) series[id + ':rings'].push(rings);
    series['c:hr'].push(samples.c ?? null);
    series['c:zone'].push(samples.c ? box.resolveZone('c', samples.c).id : null);
  };
  interval({ a: 120, b: 120, c: 120 });
  expect(box.totalRings).toBe(3);
  for (let i = 0; i < 6; i++) interval({});
  expect(box.totalRings).toBe(3);
  interval({ a: 120, b: 120, c: 140 });
  expect(box.totalRings).toBe(7);
  expect(Object.fromEntries(box.getPerUserTotals())).toEqual({ a: 2, b: 2, c: 3 });
  // Finish with 560 and 735 active intervals for a and b. Rider c earns
  // 38 active, 419 warm and 37 hot intervals including the two above.
  for (let i = 0; i < 733; i++) {
    const samples = { b: 120 };
    if (i < 558) samples.a = 120;
    if (i < 492) samples.c = i < 37 ? 120 : i < 455 ? 140 : 160;
    interval(samples);
  }
  const events = Array.from({ length: 15 }, (_, i) => ({ type: 'challenge', data: { result: i < 14 ? 'success' : 'failed' } }));
  const build = () => buildSessionSummary({ participants, series, events, treasureBox: box, intervalSeconds: 5 });
  const summary = JSON.parse(JSON.stringify(build()));
  expect(Object.values(summary.participants).map(p=>p.rings).sort((a,b)=>a-b)).toEqual([560,735,987]);
  expect(summary.rings.total).toBe(2282);
  expect(Object.values(summary.rings.buckets)).toEqual([0,1333,838,111,0]);
  expect(summary.participants.c).toMatchObject({ hr_avg: 140, hr_min: 120, zone_minutes: { active: 3.17 } });
  expect(summary.challenges).toEqual({ total: 15, succeeded: 14, failed: 1 });
  expect(logger.warn).not.toHaveBeenCalled();
  box.buckets.green++;
  expect(build().rings.buckets.green).toBe(1334);
  expect(logger.warn).toHaveBeenCalledWith('fitness.summary.rings_mismatch', { participantTotal: 2282, bucketTotal: 2283, total: 2282 });
  box.buckets.green--;
  series['a:rings'].push(561);
  expect(build().participants.a.rings).toBe(561);
  expect(logger.warn).toHaveBeenLastCalledWith('fitness.summary.rings_mismatch', { participantTotal: 2283, bucketTotal: 2282, total: 2282 });
});

it('long workout', () => {
  const profile = createRingProfiler(logger);
  for (let i = 1; i <= 1126; i++) {
    profile('one', { treasureBoxCumulativeLen: i, timelineTicks: i - 1 });
    vi.advanceTimersByTime(5000);
  }
  expect(logger.info).toHaveBeenCalledTimes(1);
  expect(logger.warn).not.toHaveBeenCalled();
  profile('one', { treasureBoxCumulativeLen: 1127, timelineTicks: 1125 });
  expect(logger.warn).toHaveBeenCalledWith('fitness-profile-treasurebox-warning', { cumulativeLen: 1127, timelineTicks: 1125 });
  profile('two', { treasureBoxCumulativeLen: 801, timelineTicks: 800 });
  expect(logger.info).toHaveBeenCalledTimes(2);
});
