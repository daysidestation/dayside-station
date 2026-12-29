import { describe, it, expect, vi } from 'vitest';
import { YamlHealthDatastore } from "./YamlHealthDatastore.mjs";

const quiet = { debug() {}, info() {}, warn() {}, error() {} };
const dataService = () => {
  const store = { read: () => null, write: () => true };
  return { user: store, household: store, system: store };
};
const session = (id, date, participants, extra = {}) => ({
  sessionId: id, date, startTime: 1790370376000, durationMs: 1233000, timezone: 'America/Los_Angeles',
  participants, media: { primary: { showTitle: 'Game Cycling', title: 'Sonic & Sega All Stars Racing' } },
  stravaActivityId: null, ...extra,
});

describe('home Fitness sessions join the workout views', () => {
  const sessions = [
    session('a', '2026-09-25', { kc: { hrAvg: 107 }, 'test-learner': { hrAvg: 132 } }),
    session('b', '2026-09-25', { 'test-learner': { hrAvg: 140 } }), // kc was not in this one
    session('c', '2026-09-24', { kc: { hrAvg: null } }, { stravaActivityId: 99 }),
  ];
  const make = (homeSessionStore) => new YamlHealthDatastore({ dataService: dataService(), homeSessionStore, logger: quiet });

  it('lists only sessions the user took part in, with that participant\'s heart rate', async () => {
    const store = make({ findInRange: async (from, to) => sessions.filter((s) => s.date >= from && s.date <= to) });
    const day = await store.getWorkoutsForDate('kc', '2026-09-25');
    expect(day.home).toEqual([{ sessionId: 'a', segmentIds: [], startTime: 1790370376000, durationMs: 1233000,
      timezone: 'America/Los_Angeles', title: 'Game Cycling—Sonic & Sega All Stars Racing', stravaActivityId: null, avgHeartrate: 107 }]);
    const range = await store.getWorkoutsForRange('kc', '2026-09-24', '2026-09-25');
    expect(range['2026-09-24'].home).toMatchObject([{ sessionId: 'c', stravaActivityId: 99, avgHeartrate: null }]);
    expect(range['2026-09-25'].home.map((s) => s.sessionId)).toEqual(['a']);
  });

  it('an unreadable fitness store does not fail the view, and is told apart from no sessions', async () => {
    const broken = make({ findInRange: async () => { throw new Error('boom'); } });
    expect(await broken.getWorkoutsForDate('kc', '2026-09-25')).toMatchObject({ home: [], homeUnreadable: true });
    const range = await broken.getWorkoutsForRange('kc', '2026-09-24', '2026-09-25');
    expect(Object.keys(range)).toEqual(['2026-09-24', '2026-09-25']);
    expect(Object.values(range).every((day) => day.homeUnreadable === true && day.home.length === 0)).toBe(true);

    const empty = make({ findInRange: async () => [] });
    expect(await empty.getWorkoutsForDate('kc', '2026-09-25')).not.toHaveProperty('homeUnreadable');
    expect(await empty.getWorkoutsForRange('kc', '2026-09-24', '2026-09-25')).toEqual({});
  });

  it('without a fitness store the views are unchanged', async () => {
    expect((await make(null).getWorkoutsForDate('kc', '2026-09-25')).home).toEqual([]);
  });
});

describe('budget reads', () => {
  it.each(['day', 'range'])('reads each workout ledger once, in parallel with home sessions, for a %s', async mode => {
    const date = '2026-09-25';
    const data = dataService();
    data.user.read = vi.fn(path => path === 'lifelog/fitness'
      ? { [date]: { activities: [{ title: 'Run' }], steps: { steps_count: 100 } } }
      : { [date]: [{ title: 'Ride' }] });
    const home = { findInRange: vi.fn(async () => []) };
    const measurementsByDate = vi.fn(async () => ({}));
    let resolve;
    const blocked = new Promise(done => { resolve = done; });
    const store = new YamlHealthDatastore({
      dataService: data, homeSessionStore: home, logger: quiet,
      observationSources: [
        { id: 'broken', workoutsByDate: async () => { throw new Error('offline'); }, measurementsByDate },
        { id: 'slow', workoutsByDate: () => blocked, measurementsByDate },
      ],
    });
    const pending = mode === 'day' ? store.getWorkoutsForDate('kc', date) : store.getWorkoutsForRange('kc', date, date);
    const started = home.findInRange.mock.calls.length;
    resolve({ [date]: [{ title: 'Swim' }] });
    const result = await pending;
    expect(data.user.read.mock.calls).toEqual([['lifelog/strava', 'kc'], ['lifelog/fitness', 'kc']]);
    expect(measurementsByDate).not.toHaveBeenCalled();
    expect(started).toBe(1);
    expect((mode === 'day' ? result : result[date]).ledgers).toEqual([
      [{ title: 'Ride' }], [{ title: 'Run' }], [], [{ title: 'Swim' }],
    ]);
    // Consumers of the full observations still get the watch step count.
    expect((await store.loadObservations('kc'))[1].measurements[date].steps).toBe(100);
    expect(measurementsByDate).toHaveBeenCalledTimes(2);
  });
});

it('uses the member’s archived samples once and excludes sentinel streams and raw samples', async () => {
  const service = dataService();
  service.user.read = vi.fn((path, user) => {
    if (path === 'lifelog/strava') return { '2026-09-25': [{ id: 42, type: 'Run', avgHeartrate: 110 }] };
    if (path === 'lifelog/strava/2026-09-25_Run_42') return { data: { heartRateOverTime: user === 'kc' ? [100, 0, 120] : [9] } };
  });
  const store = new YamlHealthDatastore({ dataService: service, logger: quiet });
  const read = async user => (await store.getWorkoutsForDate(user, '2026-09-25')).ledgers[0][0];
  expect(await read('kc')).toEqual({ id: 42, type: 'Run', avgHeartrate: 110, pulse: { mean: 110, sd: 10, low: 100, high: 120 } });
  await read('kc');
  expect((await read('other')).pulse).toBeUndefined();
  expect(service.user.read.mock.calls.filter(([path]) => path.includes('Run_42'))).toHaveLength(2);
});
