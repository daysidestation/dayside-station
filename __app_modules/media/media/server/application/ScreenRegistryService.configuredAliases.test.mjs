import { expect, it, vi } from 'vitest';
import { ScreenRegistryService } from './ScreenRegistryService.mjs';

it('folds a further screen into its device, and keeps that out of the registry file', async () => {
  const save = vi.fn();
  const registry = new ScreenRegistryService({ store: { load: async () => ({ screens: {}, aliases: {} }), save },
    configuredScreens: { list: () => [{ id: 'fleet:den', screenId: 'den', name: 'Den', type: 'browser', aliases: ['fleet:den-desk'], controls: [] }] } });
  const { screens } = await registry.list({ householdId: 'home' });
  expect(screens.map(({ id, aliases }) => [id, aliases])).toEqual([['fleet:den', ['fleet:den-desk']]]);
  expect(await registry.aliasesOf('den-desk', 'home')).toEqual(['fleet:den', 'fleet:den-desk']);
  await registry.setRoomNeighbours({ householdId: 'home', room: 'Den', neighbours: ['Hall'] });
  expect(save.mock.calls[0][0].aliases).toEqual({});
});
