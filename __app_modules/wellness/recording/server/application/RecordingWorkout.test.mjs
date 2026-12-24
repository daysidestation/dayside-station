import { describe, expect, it } from 'vitest';
import { createRecordingWorkout } from './RecordingWorkout.mjs';

const grant = { id: 'grant-1', takeId: 'take-1', instanceId: 'studio', participantId: 'popeye', state: 'recording' };
const START = 1_000_000;
const at = (second, values, extra = 0) => ({ alias: 'sensor-one', measuredAt: START + second * 1000 + extra, values });

function open(options) {
  const workout = createRecordingWorkout(options);
  workout.begin(grant, START, 'Easy Ride with Popeye');
  return workout;
}

describe('the readings of one take', () => {
  it('gives the last reading of each second, with gaps, and nothing that names the take or its sensors', () => {
    const workout = open();
    workout.add(grant, at(0, { bpm: 90 }));
    workout.add(grant, at(0, { bpm: 92 }, 700));
    workout.add(grant, at(2, { bpm: 95 }));
    workout.add(grant, at(1, { rpm: 80.4 }));
    expect(workout.finish(grant, START + 4_000)).toEqual({
      participantId: 'popeye', title: 'Easy Ride with Popeye', startedAt: START, endedAt: START + 4_000,
      heartRate: [92, null, 95, null], cadence: [null, 80.4, null, null],
    });
  });

  it('is given out once', () => {
    const workout = open();
    workout.add(grant, at(0, { bpm: 90 }));
    expect(workout.finish(grant, START + 1_000)).not.toBeNull();
    expect(workout.finish(grant, START + 1_000)).toBeNull();
    expect(workout.holds()).toBeNull();
  });

  it('ignores another take, and readings from before the start', () => {
    const workout = open();
    workout.add({ ...grant, id: 'grant-2' }, at(0, { bpm: 200 }));
    workout.add(grant, at(-1, { bpm: 200 }));
    expect(workout.finish({ ...grant, id: 'grant-2' }, START + 2_000)).toBeNull();
    expect(workout.finish(grant, START + 2_000)).toBeNull();
  });

  it('forgets everything when cleared, and when another take starts', () => {
    const workout = open();
    workout.add(grant, at(0, { bpm: 90 }));
    workout.clear();
    expect(workout.holds()).toBeNull();
    workout.add(grant, at(1, { bpm: 90 }));
    expect(workout.finish(grant, START + 2_000)).toBeNull();

    workout.begin(grant, START);
    workout.add(grant, at(0, { bpm: 90 }));
    workout.begin({ ...grant, id: 'grant-2' }, START);
    expect(workout.finish({ ...grant, id: 'grant-2' }, START + 2_000)).toBeNull();
  });

  it('holds a bounded number of readings and stops the workout there', () => {
    const workout = open({ maxSeconds: 3 });
    for (let second = 0; second < 50; second += 1) workout.add(grant, at(second, { bpm: 90 + second }));
    expect(workout.finish(grant, START + 50_000)).toMatchObject({ endedAt: START + 3_000, heartRate: [90, 91, 92], cadence: [null, null, null] });
  });
});
