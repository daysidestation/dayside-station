import { expect, it } from 'vitest';
import { readItem, readPlace } from './providers.mjs';

const providers = new Map([
  ['sample.pages', { start: () => ({ page: 1 }), readPlace: raw => (raw?.page > 0 ? { page: raw.page } : null) }],
  ['sample.steps', {
    readData: raw => (raw?.steps > 0 ? { steps: raw.steps } : null),
    start: ({ data }) => ({ left: data.steps }),
    readPlace: (raw, { data }) => (raw?.left <= data.steps ? { left: raw.left } : null),
  }],
]);
const book = { provider: 'sample.pages', id: 'komga:1', title: 'A Book' };
const steps = { provider: 'sample.steps', id: 's', title: 'Steps', data: { steps: 3 } };

it('checks saved material and drops fields outside the provider contract', () => {
  expect(readItem(providers, { ...book, data: {}, extra: true })).toEqual(book);
  expect(readItem(providers, steps)).toEqual(steps);
  for (const raw of [null, {}, { ...book, id: '' }, { ...book, title: 'x'.repeat(301) },
    { ...book, opening: '' }, { ...book, opening: 'x'.repeat(101) }, { ...steps, data: {} }, { ...steps, provider: 'gone' }])
    expect(readItem(providers, raw)).toBeNull();
});

it('starts at the first page and rejects invalid moves', () => {
  expect(readPlace(providers, book, null)).toEqual({ page: 1 });
  expect(readPlace(providers, book, { page: 0 })).toBeNull();
  expect(readPlace(providers, book, { page: 3 })).toEqual({ page: 3 });
  expect(readPlace(providers, null, {})).toBeNull();
});

it('checks data and places at both ends, including after a reload', () => {
  const item = readItem(providers, { ...steps, opening: 'new', data: { steps: 3, ignore: true } });
  expect(item).toEqual({ ...steps, opening: 'new' });
  const received = readItem(providers, JSON.parse(JSON.stringify(item)));
  expect(readPlace(providers, received, null)).toEqual({ left: 3 });
  expect(readPlace(providers, received, { left: 1, extra: true })).toEqual({ left: 1 });
  expect(readPlace(providers, received, { left: 4 })).toBeNull();
  expect(readItem(providers, { ...item, data: {} })).toBeNull();
  expect(readItem(providers, { ...item, provider: 'gone' })).toBeNull();
});

it('rejects a broken data validator when opening or restoring a lineup pick', () => {
  const broken = new Map([[book.provider, { readData() { throw new Error('invalid'); } }]]);
  expect(readItem(broken, book)).toBeNull();
});
