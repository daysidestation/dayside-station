// @vitest-environment node
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { parseListOrder, listOrderFor, orderItems, LIST_ORDERS } from './ListOrder.mjs';

const film = (title, year, addedAt, rating) => ({ title, metadata: { year, addedAt, rating } });
const items = [
  film('Toy Story 2', 1999, '2020-01-03T00:00:00Z', 7),
  film('The Incredibles', 2004, '2020-01-01T00:00:00Z', 9),
  film('A Bug\'s Life', 1998, '2020-01-02T00:00:00Z', null),
  film('Bao', null, null, 8),
];
const titles = (list) => list.map((i) => i.title);

test('only the known orders are read; case and space do not matter', () => {
  assert.equal(parseListOrder(' Title '), 'title');
  assert.equal(parseListOrder('shuffle'), null);
  assert.equal(parseListOrder(undefined), null);
  assert.deepEqual(LIST_ORDERS, ['year', 'newest', 'title', 'added', 'rating']);
});

test('a collection reads by year unless another order is asked; other lists keep their own', () => {
  assert.equal(listOrderFor(null, { type: 'collection' }), 'year');
  assert.equal(listOrderFor('title', { type: 'collection' }), 'title');
  assert.equal(listOrderFor(null, { type: 'show' }), null);
  assert.equal(listOrderFor('added', null), 'added');
});

test('each order, the items without the fact last', () => {
  assert.deepEqual(titles(orderItems(items, 'year')), ['A Bug\'s Life', 'Toy Story 2', 'The Incredibles', 'Bao']);
  assert.deepEqual(titles(orderItems(items, 'newest')), ['The Incredibles', 'Toy Story 2', 'A Bug\'s Life', 'Bao']);
  assert.deepEqual(titles(orderItems(items, 'added')), ['Toy Story 2', 'A Bug\'s Life', 'The Incredibles', 'Bao']);
  assert.deepEqual(titles(orderItems(items, 'rating')), ['The Incredibles', 'Bao', 'Toy Story 2', 'A Bug\'s Life']);
  // A leading article is not the title's first word.
  assert.deepEqual(titles(orderItems(items, 'title')), ['Bao', 'A Bug\'s Life', 'The Incredibles', 'Toy Story 2']);
});

test('no order leaves the list as the source gave it, and never changes the given array', () => {
  assert.equal(orderItems(items, null), items);
  const before = titles(items);
  orderItems(items, 'year');
  assert.deepEqual(titles(items), before);
});
