import { test } from 'node:test';
import assert from 'node:assert/strict';
import { confirmUnlock } from '../src/unlockRule.mjs';

const candidates = [{ uuid: 'p1', username: 'parent' }, { uuid: 'p2', username: 'parent' }, { uuid: 'o1', username: 'other' }];
const touch = (uuid, scores) => ({ matched: true, uuid, scores: scores ?? [{ uuid, score: 90 }] });
const run = (...touches) => confirmUnlock(async () => touches.shift() ?? { matched: false, reason: 'timeout' }, candidates);

test('grants only after two touches by the same person', async () => {
  assert.deepEqual(await run(touch('p1'), touch('p2')), { matched: true, uuid: 'p2', username: 'parent' });
});

test('one touch grants nothing', async () => {
  assert.deepEqual(await run(touch('p1')), { matched: false, reason: 'timeout' });
});

test('two different people grant nothing', async () => {
  assert.deepEqual(await run(touch('p1'), touch('o1')), { matched: false, reason: 'no-match' });
});

test('refuses a touch that reads nearly as well as someone else', async () => {
  const near = touch('p1', [{ uuid: 'p1', score: 48 }, { uuid: 'stranger', score: 41 }]);
  assert.deepEqual(await run(near, near), { matched: false, reason: 'no-match' });
});

test('the same person’s other print is not a rival', async () => {
  const own = touch('p1', [{ uuid: 'p1', score: 48 }, { uuid: 'p2', score: 47 }]);
  assert.equal((await run(own, own)).matched, true);
});
