import { expect, it } from 'vitest';
import { visitActivities } from './visitActivities.js';
import { readItem, readPlace } from '../../../__capabilities/calling/portable/providers.mjs';

const plans = { 'fitness.sets': [{ name: 'Squat', sets: 1, reps: 5 }], 'instruct.timer': { seconds: 60 } };

it.each([...visitActivities])('%s has all a visit needs', (kind, activity) => {
  for (const key of ['label', 'about']) expect(activity[key]).toBeTruthy();
  for (const key of ['name', 'start', 'give', 'take', 'leading', 'close']) expect(activity.words[key]).toBeTruthy();
  for (const key of ['icon', 'Picker', 'Stage']) expect(activity[key]).toBeTruthy();
  const item = readItem(visitActivities, { provider: kind, id: 'x', title: 'X', opening: 'k', data: plans[kind] });
  expect(item.provider).toBe(kind);
  const start = readPlace(visitActivities, item, null);
  expect(start).toBeTruthy();
  const received = readItem(visitActivities, JSON.parse(JSON.stringify(item)));
  expect(received).toEqual(item);
  expect(readPlace(visitActivities, received, JSON.parse(JSON.stringify(start)))).toEqual(start);
});

it('summarizes the checked set list for the lineup', () => {
  const provider = 'fitness.sets';
  const item = readItem(visitActivities, { provider, id: 'x', title: 'X', data: plans[provider] });
  const place = readPlace(visitActivities, item, { item: 0, count: 0, done: [[5]] });
  expect(visitActivities.get(provider).summary(place, item)).toBe('Squat 5');
});
