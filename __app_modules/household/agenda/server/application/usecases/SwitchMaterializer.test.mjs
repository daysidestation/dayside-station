import { expect, it } from 'vitest';
import { SwitchMaterializer } from './SwitchMaterializer.mjs';

function rig({ syncFails = false } = {}) {
  const order = [];
  const deps = {
    series: { activeIds: async () => ['one', 'two'] },
    sync: async ({ seriesId }) => { order.push(`sync:${seriesId}`); if (syncFails) throw Object.assign(new Error('nope'), { code: 'stale_version' }); },
    settings: { set: async ({ key, value }) => { order.push(`set:${key}=${value}`); return { changed: true }; } },
    rewrite: async ({ seriesId }) => { order.push(`write:${seriesId}`); },
    logger: { info() {}, warn() {} },
  };
  return { use: new SwitchMaterializer(deps), order };
}

it('back to the program: the flag, then every list rewritten at once', async () => {
  const { use, order } = rig();
  expect(await use.execute({ householdId: 'h', to: 'legacy', actor: 'p' })).toEqual({ materializer: 'legacy', series: ['one', 'two'] });
  expect(order).toEqual(['set:materializer=legacy', 'write:one', 'write:two']);
});

it('to the series files: every series synced first, then the flag, then the lists', async () => {
  const { use, order } = rig();
  await use.execute({ householdId: 'h', to: 'series', actor: 'p' });
  expect(order).toEqual(['sync:one', 'sync:two', 'set:materializer=series', 'write:one', 'write:two']);
});

it('a sync that fails leaves the flag as it was', async () => {
  const { use, order } = rig({ syncFails: true });
  await expect(use.execute({ householdId: 'h', to: 'series', actor: 'p' })).rejects.toMatchObject({ code: 'sync_failed' });
  expect(order).toEqual(['sync:one']);
});

it('only series or legacy', async () => {
  await expect(rig().use.execute({ householdId: 'h', to: 'other' })).rejects.toMatchObject({ code: 'invalid_request' });
});
