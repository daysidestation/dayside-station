import { expect, it, vi } from 'vitest';
import { createRewardsCache } from './rewardsCache.js';

const ok = data => ({ ok: true, data });
const week = '2026-11-09';
const board = (silver = 24, date = week) => ({ mode: 'live', week: date, rewards: {
  gems: [{ id: 'race', label: 'Race', state: 'won', holders: ['one', 'other'] }],
  personal: { one: { silver, gold: 3, gems: ['race'] }, other: { gold: 42 } },
} });
function fixture() {
  return { rewards: vi.fn(async () => ok(board())),
    stateGates: vi.fn(async () => ok({ items: [] })) };
}

it('reads once, strips sibling data and keeps captured openings immutable', async () => {
  const api = fixture();
  const cache = createRewardsCache(api);
  await cache.refresh(['one']);
  const first = cache.getLearner('one');
  expect(api.rewards).toHaveBeenCalledTimes(1);
  expect(first).toMatchObject({ week, silver: 24, gold: 3, stale: false });
  expect(JSON.stringify(first)).not.toContain('other');
  expect(first.rewards.contests[0]).toMatchObject({ mine: true, shared: true });
  api.rewards.mockResolvedValue(ok(board(30)));
  await cache.refresh();
  expect(first.silver).toBe(24);
  expect(cache.getLearner('one').silver).toBe(30);
  await cache.refresh([]);
  expect(cache.getLearner('one')).toBeUndefined();
});

it('retains only the last complete personal week during failures', async () => {
  const api = fixture();
  const cache = createRewardsCache(api);
  await cache.refresh(['one']);
  api.rewards.mockResolvedValue({ ok: false });
  await cache.refresh();
  expect(cache.getLearner('one')).toMatchObject({ week, silver: 24, stale: true });
  api.rewards.mockResolvedValue(ok(board(1, '2026-11-16')));
  await cache.refresh();
  expect(cache.getLearner('one')).toMatchObject({ week: '2026-11-16', silver: 1, stale: false });
});

it('coalesces concurrent reads and replays invalidation once', async () => {
  const api = fixture();
  const cache = createRewardsCache(api);
  const first = cache.refresh(['one']);
  expect(cache.refresh(undefined, { again: true })).toBe(first);
  await first;
  await cache.refresh();
  expect(api.rewards).toHaveBeenCalledTimes(2);
});

it('can open a first personal snapshot without a week or a ring reading', async () => {
  const api = fixture();
  api.rewards.mockResolvedValue(ok({ ...board(), week: undefined }));
  api.stateGates.mockResolvedValue({ ok: false });
  const cache = createRewardsCache(api);
  await cache.refresh(['one']);
  expect(cache.getLearner('one')).toMatchObject({ week: null, silver: 24, rings: null, stale: true });
});
