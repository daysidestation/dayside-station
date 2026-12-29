import { describe, expect, it } from 'vitest';
import { FitnessLifelogSource } from './FitnessLifelogSource.mjs';
import { HealthAggregator } from '../../../domain/health/services/HealthAggregationService.mjs';
import { AggregateHealthUseCase } from '../../../application/health/AggregateHealthUseCase.mjs';
import { YamlHealthDatastore } from '../../persistence/yaml/YamlHealthDatastore.mjs';

const DAY = '2026-01-05';
const walk = { title: 'Walk', minutes: 20, calories: 90, startTime: '08:00 am' };
const read = async (activities) => (await new FitnessLifelogSource({ read: () => ({ [DAY]: { activities } }) }).workoutsByDate('member'))[DAY];

describe('which watch rows are one workout (J16-B)', () => {
  it('two equal walks at different times stay two, through to the day record', async () => {
    const rows = await read([walk, { ...walk, startTime: '05:30 pm' }]);
    expect(rows.map((row) => row.startTime)).toEqual(['08:00 am', '05:30 pm']);
    expect(HealthAggregator.mergeWorkouts([{ source: 'fitness', workouts: rows }]).map((w) => w.calories)).toEqual([90, 90]);
  });

  it('a corrected reading replaces its original, by clock or by native ID', async () => {
    expect(await read([walk, { ...walk, calories: 110 }])).toEqual([{ ...walk, calories: 110 }]);
    const original = { id: 'w1', ...walk };
    const corrected = { id: 'w1', ...walk, startTime: '08:02 am', minutes: 22, calories: 110 };
    expect(await read([original, { ...walk, startTime: '05:30 pm' }, corrected]))
      .toEqual([corrected, { ...walk, startTime: '05:30 pm' }]);
  });

  it('without a clock, an exact repeat is dropped and a differing row is kept as its own', async () => {
    const { startTime: _clock, ...unclocked } = walk;
    expect(await read([unclocked, { ...unclocked }])).toHaveLength(1);
    expect(await read([unclocked, { ...unclocked, calories: 110 }])).toHaveLength(2);
    expect(await read([{ id: 'w1', ...unclocked }, { id: 'w2', ...unclocked }])).toHaveLength(2);
  });
});

it('rebuilds a day outside the default 15-day window when that day is asked for, and stores pounds', async () => {
  const noLog = { debug() {}, info() {}, warn() {}, error() {} };
  const files = {
    'lifelog/fitness': { [DAY]: { activities: [walk, { ...walk, startTime: '05:30 pm' }] } },
    'lifelog/weight': { [DAY]: { lbs: 180 } },
    'lifelog/health': { [DAY]: { workouts: [] }, '2025-12-31': { workouts: [{ title: 'Kept' }] } },
  };
  const store = new YamlHealthDatastore({ logger: noLog, dataService: { user: {
    read: (path) => files[path], write: (path, data) => { files[path] = data; },
  } } });
  const useCase = new AggregateHealthUseCase({ healthStore: store, logger: noLog });
  await useCase.execute('member', 15, new Date('2026-02-20T12:00:00Z'));
  expect(files['lifelog/health'][DAY].workouts).toHaveLength(0);
  await useCase.execute('member', 1, new Date(`${DAY}T12:00:00Z`));
  expect(files['lifelog/health'][DAY].workouts).toHaveLength(2);
  expect(files['lifelog/health'][DAY].weight.lbs).toBe(180);
  expect(files['lifelog/health']['2025-12-31'].workouts).toEqual([{ title: 'Kept' }]);
});

it('the window holds every date once across a clock change', () => {
  const zone = process.env.TZ;
  process.env.TZ = 'America/Los_Angeles';
  try {
    for (const now of ['2026-11-03T00:30:00Z', '2026-03-10T00:30:00Z', '2026-03-09T23:30:00Z', '2026-11-02T07:30:00Z']) {
      const dates = HealthAggregator.generateDateRange(5, new Date(now));
      const last = Date.parse(now.slice(0, 10));
      expect(dates).toEqual([0, 1, 2, 3, 4].map((back) => new Date(last - back * 86400e3).toISOString().slice(0, 10)));
    }
  } finally {
    if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone;
  }
});
