import { expect, it, vi } from 'vitest';

vi.mock('#composition/access/foundation.mjs', () => ({
  installedContracts: {},
  createAccessFoundation: () => ({
    catalog: { inventory: () => [], action: () => null }, memberships: { read: () => ({ revision: 1, members: [] }) },
    importer: {}, policies: { read: () => null }, policyStore: { read: () => null },
  }),
}));
const { createWarningMode } = await import('#composition/access/accessWarningMode.mjs');

it('once HTTP is enforced, warnings follow live updates for as long as those are open', async () => {
  const state = { enabled: true, warn: true, open: true };
  const on = {};
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const advise = vi.fn();
  const mode = createWarningMode({
    configService: { getDefaultHouseholdId: () => 'home', householdExists: () => true, getAllHouseholdIds: () => ['home'] },
    dataService: { household: { resolvePath: () => '/nowhere' }, system: { readStrictEntry: () => ({ found: true, value: state }) } },
    clock: () => 1000, logger, appRoutes: {}, advise, signedIn: () => null,
    releasePinned: true, liveEnforced: () => !state.open, setTimer: () => null, clearTimer() {},
    eventBus: { onClientConnection: fn => { on.open = fn; }, onClientSubscription: fn => { on.subscribe = fn; },
      onClientMessage: fn => { on.message = fn; }, onClientDisconnection() {} },
  });
  expect(logger.error).not.toHaveBeenCalled();
  expect(mode.active()).toBe(true);
  // The requests are judged for real now, so nothing watches them.
  expect(advise).not.toHaveBeenCalled();
  on.open('relay', {}, { headers: {} });
  on.message('relay', { source: 'mat-relay', topic: 'pressure-mat' });
  await vi.waitFor(() => expect(mode.list().map(row => row.route).sort()).toEqual(['WS connect', 'WS send mat-relay']));
  state.open = false;
  mode.check();
  expect(mode.active()).toBe(false);
  state.open = true;
  state.warn = false;
  mode.check();
  expect(mode.active()).toBe(false);
  mode.close();
});
