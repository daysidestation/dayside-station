/**
 * mergeWorkouts pairs a Strava activity with the SAME activity from
 * FitnessSyncer. Real shapes from 2026-09-08 and 2026-08-28 (strava.yml,
 * fitness.yml), where duration-only matching went wrong both ways.
 */
import { describe, it, expect } from 'vitest';
import { HealthAggregator } from "../../../../__app_modules/wellness/health/server/domain/health/services/HealthAggregationService.mjs";

const lists = (s, f) => [{ source: 'strava', workouts: s }, { source: 'fitness', workouts: f }];
const merged = (s, f) => HealthAggregator.mergeWorkouts(lists(s, f)).map(w => [w.title, w.calories]);

describe('HealthAggregator.mergeWorkouts', () => {
  it('pairs by start time, not by a coincidentally similar duration', () => {
    const strava = [
      { title: 'Game Cycling—F-Zero GX', type: 'Ride', minutes: 35.22, calories: 198, startTime: '08:02 pm' },
      { title: 'Chop Wood Carry Water—Tempo Strength', type: 'WeightTraining', minutes: 38.42, calories: 282, startTime: '12:50 pm' },
    ];
    const fitness = [
      { title: 'Strength Training', minutes: 38.42, calories: 282, startTime: '12:50 pm' },
      { title: 'Cycling', minutes: 35.21, calories: 198, startTime: '08:02 pm' },
    ];
    expect(merged(strava, fitness)).toEqual([['Game Cycling—F-Zero GX', 198], ['Chop Wood Carry Water—Tempo Strength', 282]]);
  });

  it('merges one run logged as moving time on Strava and elapsed time on the watch', () => {
    const strava = [{ title: 'Lunch Run', type: 'Run', minutes: 42.47, calories: 517, startTime: '12:54 pm' }];
    const fitness = [{ title: 'Running', minutes: 87.18, calories: 518, startTime: '12:54 pm' }];
    const out = HealthAggregator.mergeWorkouts(lists(strava, fitness));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ title: 'Lunch Run', calories: 518 });
  });

  it('keeps two genuinely separate activities of similar length apart', () => {
    const strava = [{ title: 'Morning ride', minutes: 30, calories: 200, startTime: '07:00 am' }];
    const fitness = [{ title: 'Cycling', minutes: 31, calories: 210, startTime: '06:30 pm' }];
    expect(HealthAggregator.mergeWorkouts(lists(strava, fitness))).toHaveLength(2);
  });

  it('falls back to duration when start times are missing', () => {
    const out = HealthAggregator.mergeWorkouts(lists([{ title: 'Ride', minutes: 30, calories: 200 }], [{ title: 'Cycling', minutes: 31, calories: 220 }]));
    expect(out).toHaveLength(1);
    expect(out[0].calories).toBe(220);
  });

  it('closest start wins globally: an earlier Strava row cannot steal a later one\'s closer match', () => {
    const strava = [
      { title: 'Warm-up', minutes: 10, calories: 60, startTime: '12:50 pm' },
      { title: 'Lunch Run', minutes: 42, calories: 517, startTime: '12:55 pm' },
    ];
    const fitness = [{ title: 'Running', minutes: 45, calories: 518, startTime: '12:54 pm' }];
    expect(merged(strava, fitness)).toEqual([['Warm-up', 60], ['Lunch Run', 518]]);
  });

  it('falls back to duration when only ONE side has a start time', () => {
    const out = HealthAggregator.mergeWorkouts(lists([{ title: 'Ride', minutes: 30, calories: 200, startTime: '07:00 am' }], [{ title: 'Cycling', minutes: 31, calories: 220 }]));
    expect(out).toHaveLength(1);
  });

  it('keeps every source that reported a workout, with the row each one sent', () => {
    const [run] = HealthAggregator.mergeWorkouts(lists(
      [{ id: 7, title: 'Lunch Run', type: 'Run', minutes: 42, calories: 517, startTime: '12:54 pm' }],
      [{ title: 'Running', minutes: 87, calories: 518, startTime: '12:54 pm', avgHeartrate: 151 }]));
    expect(run.sources).toEqual(['strava', 'fitness']);
    expect(run.source).toBe('strava+fitness');
    expect(run.isMerged()).toBe(true);
    expect(run).toMatchObject({ type: 'Run', duration: 42, longestMinutes: 87, avgHr: 151 });
    expect(run.details.strava.id).toBe(7);
    expect(run.details.fitness.title).toBe('Running');
  });

  it('merges a third source it has never heard of by the same rules', () => {
    const out = HealthAggregator.mergeWorkouts([
      ...lists([{ title: 'Lunch Run', type: 'Run', minutes: 42, calories: 517, startTime: '12:54 pm' }], []),
      { source: 'ring', workouts: [
        { title: 'Run', minutes: 43, calories: 530, startTime: '12:55 pm' },
        { title: 'Evening walk', minutes: 25, calories: 90, startTime: '07:10 pm' },
      ] },
    ]);
    expect(out.map(w => [w.title, w.source, w.calories])).toEqual([
      ['Lunch Run', 'strava+ring', 530],
      ['Evening walk', 'ring', 90],
    ]);
    expect(out[1].type).toBe('Activity');
  });
});
