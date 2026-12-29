import { expect, it } from 'vitest';
import { accepts, advance, position, prescribe } from './coaching.mjs';
import { expandWorkout, makeWorkout } from './workout.mjs';
import { prescription, readWorkout, suggestion } from '../../../shared/coaching.mjs';

const workout = makeWorkout({ id: 'squat', groups: [{ exercises: [{ sets: 3, reps: 8, slug: 'squat', restSeconds: 10 }] }] });
const plan = { steps: expandWorkout(workout), playlist: '', playlists: [] };
const activity = (state, input, now = 100) => advance(state, plan, { action: 'activity', input }, now);

it('validates prescription boundaries and keeps recommendations separate from media purpose', () => {
  const item = { owner: 'fitness', id: 'squat', revision: prescription({ source: 'a'.repeat(64), sets: 2, reps: 6, restSeconds: 20 }) };
  expect(expandWorkout(prescribe(workout, readWorkout(item)))).toHaveLength(3);
  expect(readWorkout({ ...item, id: '../private' })).toBeNull();
  expect(readWorkout({ ...item, revision: item.revision + 'https://unauthorized' })).toBeNull();
  expect(suggestion({ study: true, duration: 3600 })).toContain('Demonstration');
  expect(suggestion({ duration: 3600 })).toContain('Complete video');
  expect(readWorkout(item).id).toBe('squat');
});

it('takes manual reps only on the current work step and refuses credit, arbitrary music and capture commands', () => {
  const initial = Object.freeze(position(null, plan, 100));
  const log = { type: 'log', index: 0, reps: 6 };
  for (const input of [{ type: 'capture' }, { type: 'demo' }, { ...log, credit: 1 }, { ...log, reps: 0 },
    { type: 'playlist', id: 'https://unapproved' }, { type: 'pause', pulse: 99 }]) expect(accepts(input)).toBe(false);
  expect(activity(initial, { type: 'playlist', id: 'unlisted' })).toBeNull();
  const second = activity(initial, log);
  expect(second.reps).toEqual([6]);
  expect(initial.reps).toEqual([]);
  expect(activity(second, log)).toBeNull();
  expect(activity(second, { ...log, index: 2 })).toBeNull();
  const held = advance(second, plan, { action: 'hold' }, 200);
  expect(held.held).toBe(9900);
  expect(advance(held, plan, { action: 'resume' }, 50000).until).toBe(59900);
  expect(position(JSON.stringify(second), plan, 10100).index).toBe(2);
});
