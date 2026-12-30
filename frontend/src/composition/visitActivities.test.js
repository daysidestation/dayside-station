import { expect, it } from 'vitest';
import { visitActivities } from './visitActivities.js';
import { nothingOpen, visitRules } from '../../../__app_modules/learning/instruct/portable/visit.mjs';

const plans = { 'fitness.sets': [{ name: 'Squat', sets: 1, reps: 5 }], 'instruct.timer': { seconds: 60 } };

it.each([...visitActivities])('%s has all a visit needs', (kind, activity) => {
  for (const key of ['label', 'about']) expect(activity[key]).toBeTruthy();
  for (const key of ['name', 'start', 'give', 'take', 'leading', 'close']) expect(activity.words[key]).toBeTruthy();
  for (const key of ['icon', 'Picker', 'Stage']) expect(activity[key]).toBeTruthy();
  const { openActivity, readVisitMessage } = visitRules(visitActivities);
  const shared = openActivity(nothingOpen, { kind, id: 'x', title: 'X', plan: plans[kind] }, 'k');
  expect(shared.activity?.kind).toBe(kind);
  // What one end opens, the other end reads.
  expect(readVisitMessage(JSON.parse(JSON.stringify({ type: 'shared', shared }))).shared).toEqual(shared);
});
