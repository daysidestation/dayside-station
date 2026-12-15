import { expect, it } from 'vitest';
import { SwitchHeldReads } from './SwitchHeldReads.mjs';

function rig() {
  const order = [];
  const use = new SwitchHeldReads({
    series: { activeIds: async () => ['one', 'two'] },
    settings: { set: async ({ key, value, actor }) => { order.push(`set:${key}=${value}:${actor}`); return { changed: true }; } },
    rewrite: async ({ seriesId }) => { order.push(`write:${seriesId}`); },
    logger: { info() {}, warn() {} },
  });
  return { use, order };
}

it('back to the legacy history: the setting, then every list rewritten at once', async () => {
  const { use, order } = rig();
  expect(await use.execute({ householdId: 'h', to: 'legacy', actor: 'p' })).toEqual({ heldReads: 'legacy', series: ['one', 'two'] });
  expect(order).toEqual(['set:held_reads=legacy:p', 'write:one', 'write:two']);
});

it('to the closed date files the same way', async () => {
  const { use, order } = rig();
  await use.execute({ householdId: 'h', to: 'closed' });
  expect(order).toEqual(['set:held_reads=closed:null', 'write:one', 'write:two']);
});

it('only closed or legacy, and nothing is written otherwise', async () => {
  const { use, order } = rig();
  await expect(use.execute({ householdId: 'h', to: 'series' })).rejects.toMatchObject({ code: 'invalid_request' });
  expect(order).toEqual([]);
});
