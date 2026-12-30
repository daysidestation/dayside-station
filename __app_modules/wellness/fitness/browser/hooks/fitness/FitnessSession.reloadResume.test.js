import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock("../../../../../../frontend/src/lib/api.mjs", () => ({ DaysideAPI: vi.fn() }));
const { DaysideAPI } = await import("../../../../../../frontend/src/lib/api.mjs");

const KEY = 'fitness.live-workout.v1';
const START = new Date(2026, 4, 4, 18, 0, 0).getTime();
const sample = (hr = 120) => ({ deviceId: '1001', type: 'heart_rate', profile: 'heart_rate', heartRate: hr,
  data: { heartRate: hr }, timestamp: Date.now() });
const saved = (sessionId, extra = {}) => ({ resumable: true, finalized: false, session: {
  sessionId, startTime: START, endTime: START + 20 * 60_000, durationMs: 20 * 60_000,
  timeline: { series: {}, events: [], tick_count: 240 }, ...extra } });

// A page load: the module's own memory starts again, localStorage does not.
async function loadPage() {
  vi.resetModules();
  const { FitnessSession } = await import("./FitnessSession.js");
  const session = new FitnessSession();
  session.setKioskMode(true);
  return session;
}
async function wearStrap(session, seconds) {
  for (let i = 0; i < seconds; i++) {
    session.ingestData(sample());
    await vi.advanceTimersByTimeAsync(1000);
  }
}
const asked = () => DaysideAPI.mock.calls.map(([path]) => path).filter(path => path.includes('/resumable'));

describe('a page reload during a workout', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(START);
    localStorage.clear();
    DaysideAPI.mockReset();
    DaysideAPI.mockResolvedValue({});
  });
  afterEach(() => { vi.useRealTimers(); });

  it('carries on the same workout with nothing playing, instead of starting a second one', async () => {
    const before = await loadPage();
    await wearStrap(before, 30);
    const id = before.sessionId;
    expect(id).toBeTruthy();

    DaysideAPI.mockImplementation(async path => (path.includes('resumable?sessionId=') ? saved(id) : {}));
    const after = await loadPage();
    await wearStrap(after, 12);
    expect(after.sessionId).toBe(id);
    expect(after.startTime).toBe(START);
    expect(asked()).toEqual([`api/v1/fitness/resumable?sessionId=${id}`]);
  });

  it.each([['was finalized', { ...saved('x'), finalized: true }], ['was never saved', { resumable: false }]])(
    'starts a new workout when the old one %s', async (_why, answer) => {
      localStorage.setItem(KEY, JSON.stringify({ sessionId: 'fs_20260504173000', at: START - 10_000 }));
      DaysideAPI.mockImplementation(async path => (path.includes('sessionId=') ? answer : {}));
      const session = await loadPage();
      await wearStrap(session, 12);
      expect(session.sessionId).toBeTruthy();
      expect(session.sessionId).not.toBe('fs_20260504173000');
    });

  it('does not reach back to a workout last seen more than five minutes ago', async () => {
    localStorage.setItem(KEY, JSON.stringify({ sessionId: 'fs_old', at: START - 6 * 60_000 }));
    const session = await loadPage();
    await wearStrap(session, 12);
    expect(session.sessionId).toBeTruthy();
    expect(asked()).toEqual([]);
  });

  it('waits out the ten minutes after an automatic end, reload or not', async () => {
    const before = await loadPage();
    await wearStrap(before, 30);
    before.endSession('empty_roster');

    const after = await loadPage();
    await wearStrap(after, 9 * 60);
    expect(after.sessionId).toBeNull();
    await wearStrap(after, 80);
    expect(after.sessionId).toBeTruthy();
  });

  it('forgets the workout once somebody ends it', async () => {
    const session = await loadPage();
    await wearStrap(session, 30);
    session.endSession('user_initiated');
    expect(localStorage.getItem(KEY)).toBeNull();
  });
});
