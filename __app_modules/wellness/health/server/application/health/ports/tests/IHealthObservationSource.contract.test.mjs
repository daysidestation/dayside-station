import { describe, expect, it } from 'vitest';
import { brokenRules, describePortContract } from '../../../../../../../../tests/_lib/portContract.mjs';
import { DAY, WORLD, observationSourceContract } from './IHealthObservationSource.contract.mjs';
import { IHealthObservationSource } from '../IHealthObservationSource.mjs';
import { StravaLifelogSource } from '../../../../adapters/health/sources/StravaLifelogSource.mjs';
import { FitnessLifelogSource } from '../../../../adapters/health/sources/FitnessLifelogSource.mjs';
import { InMemoryObservationSource } from '../../../../adapters/health/sources/InMemoryObservationSource.mjs';
import { YamlHealthDatastore } from '../../../../adapters/persistence/yaml/YamlHealthDatastore.mjs';
import { AggregateHealthUseCase } from '../../AggregateHealthUseCase.mjs';
import { BudgetService } from '../../BudgetService.mjs';
import { dehydrateHealthMetricRecord } from '../../../../adapters/persistence/yaml/HealthMetricRecordCodec.mjs';

// Each stored lifelog has its own file shape; these turn the plain world into it.
const stravaFile = ({ workouts }) => workouts;
const fitnessFile = ({ workouts, measurements }) => Object.fromEntries(
  [...new Set([...Object.keys(workouts), ...Object.keys(measurements)])].map((date) => [date, {
    ...(measurements[date] ? { steps: { steps_count: measurements[date].steps, calories: measurements[date].activeEnergy } } : {}),
    activities: workouts[date] || [],
  }]));

describePortContract('IHealthObservationSource', observationSourceContract, {
  'stored Strava lifelog': (world) => new StravaLifelogSource({ read: () => stravaFile(world) }),
  'stored watch lifelog': (world) => new FitnessLifelogSource({ read: () => fitnessFile(world) }),
  'in memory': (world) => new InMemoryObservationSource({ id: 'ring', ...world }),
});

it('a source that renames the fields breaks the contract', async () => {
  class Renamed extends InMemoryObservationSource {
    async workoutsByDate(userId) {
      const days = await super.workoutsByDate(userId);
      return Object.fromEntries(Object.entries(days).map(([date, rows]) => [date, rows.map(({ minutes, ...row }) => ({ ...row, moving_time: minutes * 60 }))]));
    }
    async measurementsByDate() { return { [DAY]: { steps_count: 9500 } }; }
  }
  expect(await brokenRules(observationSourceContract, (world) => new Renamed({ id: 'renamed', ...world })))
    .toEqual(expect.arrayContaining(['gives workouts keyed by date, in the shared field names', 'measurements use only the shared names, and leave out what was not taken']));
});

it('the watch lifelog drops a workout its harvester wrote twice', async () => {
  const [run] = WORLD.workouts[DAY];
  const source = new FitnessLifelogSource({ read: () => ({ [DAY]: { activities: [run, { ...run }] } }) });
  expect((await source.workoutsByDate('alice'))[DAY]).toEqual([run]);
});

it('the bare port meets none of it', async () => {
  expect(await brokenRules(observationSourceContract, () => new IHealthObservationSource())).toHaveLength(Object.keys(observationSourceContract).length);
});

describe('a third source the health owner has never heard of', () => {
  const quiet = { debug() {}, info() {}, warn() {}, error() {} };
  const files = {
    'lifelog/weight': Object.fromEntries(['2026-09-06', '2026-09-07', DAY].map((date) => [date, { lbs: 180, lbs_adjusted_average: 180, fat_percent: 20 }])),
    'lifelog/strava': { [DAY]: [{ id: 7, title: 'Lunch Run', type: 'Run', minutes: 42, calories: 517, startTime: '12:54 pm' }] },
    'lifelog/fitness': { [DAY]: { steps: { steps_count: 4000, calories: 150 }, activities: [{ title: 'Running', minutes: 87, calories: 518, startTime: '12:54 pm' }] } },
  };
  const ring = new InMemoryObservationSource({
    id: 'ring',
    workouts: { [DAY]: [
      { title: 'Run', minutes: 43, calories: 530, startTime: '12:55 pm' },
      { title: 'Evening walk', minutes: 25, calories: 90, startTime: '07:10 pm' },
    ], '2026-09-07': [{ title: 'Yoga', type: 'Yoga', minutes: 30, calories: 110, startTime: '06:30 am' }] },
    measurements: { [DAY]: { steps: 4100, maxHeartRate: 171 }, '2026-09-07': { steps: 7200 } },
  });
  const store = (observationSources) => {
    const saved = {};
    const user = { read: (path) => saved[path] ?? files[path] ?? null, write: (path, data) => { saved[path] = data; return true; } };
    return { saved, healthStore: new YamlHealthDatastore({ dataService: { user, household: user, system: user }, observationSources, logger: quiet }) };
  };

  it('shows in the day view, merged with the sources already there', async () => {
    const { healthStore, saved } = store([ring]);
    const days = await new AggregateHealthUseCase({ healthStore, logger: quiet }).execute('alice', 2, new Date(`${DAY}T12:00:00Z`));

    expect(days[DAY].workouts.map((w) => [w.title, w.source, w.calories])).toEqual([
      ['Lunch Run', 'strava+fitness+ring', 530],
      ['Evening walk', 'ring', 90],
    ]);
    // The leading sources still supply what they state; the new one fills in the rest.
    expect(days[DAY].steps).toMatchObject({ count: 4000, calories: 150, maxHr: 171 });
    // A day only the new source knows about.
    expect(days['2026-09-07'].workouts.map((w) => [w.title, w.type, w.source])).toEqual([['Yoga', 'Yoga', 'ring']]);
    expect(days['2026-09-07'].steps.count).toBe(7200);

    // Stored: the joined source IDs, and each source's own row under its ID.
    const stored = saved['lifelog/health'][DAY].workouts[0];
    expect(stored).toMatchObject({ source: 'strava+fitness+ring', strava: { id: 7 }, fitness: { title: 'Running' }, ring: { title: 'Run' } });
    expect(dehydrateHealthMetricRecord(days[DAY]).workouts[1]).toMatchObject({ source: 'ring', ring: { title: 'Evening walk' } });
  });

  it('is the exercise ledger for a day the other sources hold nothing', async () => {
    const { healthStore } = store([ring]);
    const range = await healthStore.getWorkoutsForRange('alice', '2026-09-07', DAY);
    expect(range['2026-09-07'].ledgers).toEqual([[], [], [expect.objectContaining({ title: 'Yoga', calories: 110 })]]);
    expect(range[DAY].ledgers.map((rows) => rows.length)).toEqual([1, 1, 2]);

    const budget = new BudgetService({
      healthStore,
      goalsStore: { load: async () => ({ targetWeightLbs: 170, weeklyRateLbs: 1, activityBaseline: 1.35, budgetFloor: 1200, heightIn: 70, birthYear: 1986, sex: 'male' }) },
      nutriListStore: { findByDate: async () => [], findByDateRange: async () => [] },
      clock: { now: () => new Date(`${DAY}T20:00:00Z`).getTime() },
      logger: quiet,
    });
    const days = await budget.getBudgetRange('alice', '2026-09-07', DAY);
    const exercise = Object.fromEntries(days.map((day) => [day.date, day.exercise ?? day.error]));
    expect(exercise).toMatchObject({ '2026-09-07': 110, [DAY]: 517 });
  });

  it('a failed source never erases what it supplied before; an empty one does (SD06.2)', async () => {
    const today = new Date(`${DAY}T12:00:00Z`);
    const { healthStore, saved } = store([ring]);
    await new AggregateHealthUseCase({ healthStore, logger: quiet }).execute('alice', 2, today);
    const before = structuredClone(saved['lifelog/health']);
    const rerun = async (source) => {
      const next = store([source]);
      Object.assign(next.saved, structuredClone(before));
      next.saved['lifelog/health'] = structuredClone(before);
      const days = await new AggregateHealthUseCase({ healthStore: next.healthStore, logger: quiet }).execute('alice', 2, today);
      return { days, stored: next.saved['lifelog/health'] };
    };
    class Down extends InMemoryObservationSource { async measurementsByDate() { throw new Error('offline'); } }
    const down = await rerun(new Down({ id: 'ring' }));
    expect(down.stored).toEqual(before);
    expect(down.days['2026-09-07'].workouts.map(({ title }) => title)).toEqual(['Yoga']);
    const empty = await rerun(new InMemoryObservationSource({ id: 'ring' }));
    expect(empty.stored['2026-09-07'].workouts).toEqual([]);
    expect(empty.stored[DAY].workouts).toHaveLength(1);
  });

  it('marks the budget incomplete while a source is unavailable', async () => {
    class Down extends InMemoryObservationSource { async workoutsByDate() { throw new Error('offline'); } }
    const { healthStore } = store([new Down({ id: 'ring' })]);
    expect(await healthStore.getWorkoutsForDate('alice', DAY)).toMatchObject({ sourceUnreadable: true });
    expect(await healthStore.getWorkoutsForRange('alice', '2026-09-07', DAY)).toMatchObject({ '2026-09-07': { sourceUnreadable: true }, [DAY]: { sourceUnreadable: true } });
    expect(await store([ring]).healthStore.getWorkoutsForDate('alice', DAY)).not.toHaveProperty('sourceUnreadable');
  });

  it('a source that fails reads as empty and does not take the others down', async () => {
    class Down extends InMemoryObservationSource { async workoutsByDate() { throw new Error('offline'); } }
    const { healthStore } = store([new Down({ id: 'down' })]);
    const observations = await healthStore.loadObservations('alice');
    expect(observations.map(({ source }) => source)).toEqual(['strava', 'fitness', 'down']);
    expect(observations[2]).toEqual({ source: 'down', workouts: {}, measurements: {}, unavailable: true });
    expect(observations[0].workouts[DAY]).toHaveLength(1);
  });
});
