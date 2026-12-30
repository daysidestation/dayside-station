import { expect, it } from 'vitest';
import { choose, countRep, finishSet, finished, parsePlan, readPlan, readWorkout, reopenSet, startWorkout, summary } from './workout.mjs';
import { move, nothingOpen, openActivity, readVisitMessage } from './visit.mjs';

const plan = [{ name: 'Squat', sets: 2, reps: 10 }, { name: 'Row', sets: 1, reps: 12 }];
const reps = (at, n) => Array.from({ length: n }).reduce(now => countRep(now), at);

it('reads a set list the way people write one', () => {
  expect(parsePlan('Squat 2x10\n\n1 × 12 Row\nPlank')).toEqual([...plan, { name: 'Plank', sets: 1, reps: 10 }]);
  for (const bad of ['', '3x10', 'Squat 0x5', 'Squat 99x5']) expect(parsePlan(bad)).toBeNull();
  expect(readPlan([{ name: 'Squat', sets: 1.5, reps: 1 }])).toBeNull();
});
it('counts, closes sets and moves on to what is left', () => {
  let at = finishSet(reps(startWorkout({ plan }), 10), plan);
  expect(at).toEqual({ item: 0, count: 0, resting: true, done: [[10], []] });
  expect(finishSet(at, plan)).toBe(at); // nothing counted
  at = finishSet(reps(at, 8), plan);
  expect(at.item).toBe(1);
  expect(finished(at, plan)).toBe(false);
  at = finishSet(reps(at, 12), plan);
  expect(finished(at, plan)).toBe(true);
  expect(summary(at, plan)).toBe('Squat 10, 8 · Row 12');
  expect(reopenSet(choose(at, 0))).toEqual({ item: 0, count: 8, resting: false, done: [[10], [12]] });
  expect(countRep(startWorkout({ plan }), -1).count).toBe(0);
  expect(finishSet(reps(choose(startWorkout({ plan }), 1), 5), plan).item).toBe(0); // back to the one skipped
});
it('travels in a visit like any other material', () => {
  const open = openActivity(nothingOpen, { kind: 'workout', id: 'sets:1', title: 'Today', plan }, 'k');
  const next = move(open, 'teacher', 'k', countRep(open.at));
  expect(next.at.count).toBe(1);
  expect(readVisitMessage(JSON.parse(JSON.stringify({ type: 'shared', shared: next, camera: true }))).shared).toEqual(next);
  expect(move(open, 'teacher', 'k', { item: 7, count: 0, done: [[], []] })).toBe(open);
  expect(readWorkout({ item: 0, count: 0, done: [[]] }, { plan })).toBeNull();
  expect(readVisitMessage({ type: 'shared', shared: { ...open, activity: { ...open.activity, plan: [] } } })).toBeNull();
});
