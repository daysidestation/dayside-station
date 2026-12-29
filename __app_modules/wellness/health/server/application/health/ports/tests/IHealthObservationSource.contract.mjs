/**
 * What every workout and measurement source owes the health owner.
 *
 * `make(world)` builds a source that holds `world`:
 *   { workouts: { [date]: [{ title, minutes, calories, startTime }] },
 *     measurements: { [date]: { steps, activeEnergy } } }
 * A source that takes no measurements of its own returns none for any date.
 */
import assert from 'node:assert/strict';
import { DAILY_MEASUREMENTS } from '../../../../domain/health/services/DailyMeasurements.mjs';

export const DAY = '2026-09-08';
export const WORLD = Object.freeze({
  workouts: { [DAY]: [
    { title: 'Lunch Run', minutes: 42, calories: 517, startTime: '12:54 pm' },
    { title: 'Evening Ride', minutes: 35, calories: 198, startTime: '08:02 pm' },
  ] },
  measurements: { [DAY]: { steps: 9500, activeEnergy: 310 } },
});

export const observationSourceContract = {
  'has a short, stable name': async (make) => {
    const a = await make(WORLD);
    const b = await make(WORLD);
    assert.match(a.id, /^[a-z][a-z0-9_-]{0,31}$/);
    assert.equal(a.id, b.id);
  },

  'gives workouts keyed by date, in the shared field names': async (make) => {
    const days = await (await make(WORLD)).workoutsByDate('alice');
    assert.deepEqual(Object.keys(days), [DAY]);
    assert.deepEqual(days[DAY].map(({ title, minutes, calories, startTime }) => ({ title, minutes, calories, startTime })), WORLD.workouts[DAY]);
  },

  'a day with nothing is absent or empty, never an error': async (make) => {
    const source = await make({ workouts: {}, measurements: {} });
    assert.deepEqual(Object.values(await source.workoutsByDate('alice')).flat(), []);
    assert.deepEqual(Object.keys(await source.measurementsByDate('alice')), []);
  },

  'keeps fields the contract does not name': async (make) => {
    const extra = { ...WORLD, workouts: { [DAY]: [{ ...WORLD.workouts[DAY][0], cadence: 81, gear: { id: 'shoe-1' } }] } };
    const [row] = (await (await make(extra)).workoutsByDate('alice'))[DAY];
    assert.equal(row.cadence, 81);
    assert.deepEqual(row.gear, { id: 'shoe-1' });
  },

  'a day with workouts and no measurements has none, not zeros': async (make) => {
    const days = await (await make({ ...WORLD, measurements: {} })).measurementsByDate('alice');
    assert.deepEqual(days[DAY] ?? {}, {});
  },

  'measurements use only the shared names, and leave out what was not taken': async (make) => {
    const source = await make(WORLD);
    const days = await source.measurementsByDate('alice');
    for (const values of Object.values(days)) {
      for (const [metric, value] of Object.entries(values)) {
        assert.ok(metric in DAILY_MEASUREMENTS, `${metric} is not a shared measurement`);
        assert.equal(typeof value, 'number');
      }
    }
    if (days[DAY]) assert.deepEqual(days[DAY], WORLD.measurements[DAY]);
  },
};
