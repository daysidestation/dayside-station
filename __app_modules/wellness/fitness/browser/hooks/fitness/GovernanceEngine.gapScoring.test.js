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
  const session = { transportCollectionHeld: false };
  const engine = new GovernanceEngine(session);
  const activeParticipants = ['a', 'b', 'c', 'guest'];
  const zoneRankMap = { cool: 0, active: 1 };
  const evaluate = (userZoneMap, stepping = false) => {
    engine._captureLatestInputs({
      activeParticipants, guestIds: ['guest'], userZoneMap, zoneRankMap,
      equipmentRiderMap: { mat: 'c' }, activityMetricMap: { mat: { online: true, active: stepping } }
    });
    return engine._evaluateZoneRequirement('active', 'all', activeParticipants, userZoneMap, zoneRankMap, {}, 4);
  };
  const empty = Object.freeze({});
  for (let i = 0; i < 9; i++) {
    expect(evaluate(empty)).toMatchObject({ missingUsers: ['a', 'b', 'c'], actualCount: 0 });
    vi.advanceTimersByTime(7500);
  }
  session.transportCollectionHeld = true;
  evaluate(empty);
  session.transportCollectionHeld = false;
  expect(evaluate(empty, true)).toMatchObject({ missingUsers: ['a', 'b'], metUsers: ['c'] });
  expect(evaluate({ a: 'active', b: 'active', c: 'cool' }).satisfied).toBe(false);
  expect(evaluate({ a: 'active', b: 'active' }, true).satisfied).toBe(true);
  const summaries = logger.info.mock.calls.filter(([event]) => event === 'participant.zone.misses').map(([, data]) => data);
  expect(summaries.map(s => s.count)).toEqual([8, 8, 8, 1, 2, 2]);
  expect(summaries.map(s => s.key)).toEqual(['a', 'b', 'c', 'c', 'a', 'b']);
  expect(zoneEvidenceStatus('a', {}, new Set(), true)).toBe('stalled');
  expect(zoneEvidenceStatus('a', {}, new Set(['a']), false)).toBe('activity');
});

it('score reconciliation', () => {
  const box = new FitnessTreasureBox({ startTime: Date.now(), timebase: {} });
  box.buckets = { blue: 0, green: 0, yellow: 0, orange: 0, red: 0 };
  const participants = { a: {}, b: {}, c: {} };
  for (const id of Object.keys(participants)) box.perUser.set(id, { profileId: id, totalRings: 0 });
  const awards = [['a', 'green', 560], ['b', 'green', 735], ['c', 'green', 38], ['c', 'yellow', 838], ['c', 'orange', 111]];
  const credit = () => awards.forEach(([userId, color, rings]) =>
    box.awardBonus({ userId, color, rings, idempotencyKey: userId + color }));
  credit();
  vi.advanceTimersByTime(30000);
  box.processTick(6, new Set());
  credit();
  const series = Object.fromEntries([...box.getPerUserTotals()].map(([id, rings]) => [id + ':rings', [rings, null, rings]]));
  series['c:hr'] = [120, null, 140];
  series['c:zone'] = ['active', null, 'active'];
  const events = Array.from({ length: 15 }, (_, i) => ({ type: 'challenge', data: { result: i < 14 ? 'success' : 'failed' } }));
  const build = () => buildSessionSummary({ participants, series, events, treasureBox: box, intervalSeconds: 5 });
  const summary = JSON.parse(JSON.stringify(build()));
  expect(Object.values(summary.participants).map(p=>p.rings).sort((a,b)=>a-b)).toEqual([560,735,987]);
  expect(summary.rings.total).toBe(2282);
  expect(Object.values(summary.rings.buckets)).toEqual([0,1333,838,111,0]);
  expect(summary.participants.c).toMatchObject({ hr_avg: 130, hr_min: 120, zone_minutes: { active: 0.17 } });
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
