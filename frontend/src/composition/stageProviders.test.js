import { expect, it } from 'vitest';
import { stageProviders } from './stageProviders.js';
import { readItem, readPlace } from '../../../__capabilities/calling/portable/providers.mjs';

const plans = { 'fitness.sets': [{ name: 'Squat', sets: 1, reps: 5 }], 'instruct.timer': { seconds: 60 } };

it.each([...stageProviders])('%s has all a visit needs', (kind, activity) => {
  for (const key of ['label', 'about']) expect(activity[key]).toBeTruthy();
  // What nobody leads has no words for handing it over.
  for (const key of ['name', 'start', ...(activity.words.give ? ['give', 'take', 'leading'] : []), 'close']) expect(activity.words[key]).toBeTruthy();
  for (const key of ['icon', 'Picker', 'View']) expect(activity[key]).toBeTruthy();
  const item = readItem(stageProviders, { provider: kind, id: 'x', title: 'X', opening: 'k', data: plans[kind] });
  expect(item.provider).toBe(kind);
  const start = readPlace(stageProviders, item, null);
  expect(start).toBeTruthy();
  const received = readItem(stageProviders, JSON.parse(JSON.stringify(item)));
  expect(received).toEqual(item);
  expect(readPlace(stageProviders, received, JSON.parse(JSON.stringify(start)))).toEqual(start);
});

it('summarizes the checked set list for the lineup', () => {
  const provider = 'fitness.sets';
  const item = readItem(stageProviders, { provider, id: 'x', title: 'X', data: plans[provider] });
  const place = readPlace(stageProviders, item, { item: 0, count: 0, done: [[5]] });
  expect(stageProviders.get(provider).summary(place, item)).toBe('Squat 5');
});

it('round trips a later book page and leaves arrow keys to the reader', () => {
  const item = readItem(stageProviders, { provider: 'library.book', id: 'library:1', title: 'Wildlife', opening: 'k' });
  const place = readPlace(stageProviders, item, { page: 17 });
  const received = JSON.parse(JSON.stringify({ item, place }));
  expect(readPlace(stageProviders, readItem(stageProviders, received.item), received.place)).toEqual({ page: 17 });
  expect(stageProviders.get(item.provider).ownsArrows).toBe(true);
});

it('offers the countdown in a compact space', () => {
  expect(stageProviders.get('instruct.timer').compact).toBe(true);
});
