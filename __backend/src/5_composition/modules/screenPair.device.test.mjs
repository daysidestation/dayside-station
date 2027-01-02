import { beforeEach, expect, it, vi } from 'vitest';

vi.mock('#adapters/scheduling/NodeApplicationScheduler.mjs', () => ({ NodeApplicationScheduler: class { every() { return () => {}; } after() { return () => {}; } } }));
import { staysHere } from '#shared-contracts/device-activity/moving.mjs';
import { createScreenPairs } from './screenPair.mjs';
import { DeviceScreens } from '#apps/devices/services/DeviceScreens.mjs';
import { DeviceActivityService } from '#apps/devices/services/DeviceActivityService.mjs';

const screensOf = [{ deviceId: 'den', screens: [
  { id: 'tv', name: 'TV', page: 'den', display: 'tv' }, { id: 'desk', name: 'Desk', page: 'den-desk', display: null }] }];
let heard, power, last, sent, shown, screens, service, activityService, take, moves;

beforeEach(async () => {
  heard = {}; power = 'off'; sent = []; shown = [];
  last = { 'den~desk': { online: true, lastSeenAt: 't', snapshot: { state: 'playing', currentItem: { contentId: 'song:1', title: 'Song' } } } };
  take = { ok: true }; moves = [];
  screens = new DeviceScreens({ list: () => screensOf });
  activityService = new DeviceActivityService({ screens });
  const command = (name, answer = () => ({ ok: true })) => async (id, ...args) => { sent.push([name, id, args[0]?.action ?? args[1]?.op]); if (args[0]?.move) moves.push(args[0].move); shown.push(screens.heardAs('den-desk').includes('den')); return answer(); };
  service = createScreenPairs({ screens, activityService, grants: null, logger: null,
    configService: { getHouseholdAppConfig: () => null }, eventBus: { broadcast: (topic, view) => { heard[topic] = view; } },
    deviceService: { get: () => ({ getState: async () => ({ power: { displays: { tv: power } } }) }) },
    reports: { latest: () => ({ online: true, report: { displays: [{ id: 'tv', connected: true }] } }), nudge() {} },
    sessions: { getSnapshot: id => last[id] ?? null, transport: command('transport'), queue: command('queue'), adoptSnapshot: command('adopt', () => take) },
    livenessService: { getLastSnapshot: id => last[id] ?? null }, gateway: { publishDeviceState: vi.fn(state => sent.push(['state', state.deviceId])) } });
  await service.tick();
  sent = []; shown = [];
});

it('sends to the monitor while the TV is off', () => {
  expect(screens.pageOf('den')).toBe('den-desk');
  expect(service.answer('den').lead).toBe(false);
});

it('moves what plays to the TV when it comes on, and nobody hears the device change on the way', async () => {
  power = 'on';
  await service.tick();
  expect(sent.map(([name, id, what]) => [name, id, what].filter(Boolean).join(' '))).toEqual(
    ['transport den~desk pause', 'adopt den~tv', 'transport den~desk stop', 'queue den~desk clear']);
  expect(shown).toEqual([false, false, false, false]);
  expect([screens.pageOf('den'), service.answer('den').lead]).toEqual(['den', true]);
});

it('stays with the monitor when the TV cannot take it', async () => {
  power = 'on'; take = { ok: false };
  await service.tick();
  expect(screens.pageOf('den')).toBe('den-desk');
  expect(screens.heardAs('den-desk')).toEqual(['den~desk', 'den']);
  expect(sent.at(-1)).toEqual(['state', 'den']);
});

it('says what its screens are doing', async () => {
  const said = () => service.screens('den').map(({ page, power, role }) => [page, power, role]);
  expect(said()).toEqual([['den', 'off', 'sidecar'], ['den-desk', 'on', 'main']]);
  power = 'on';
  await service.tick();
  expect(said()).toEqual([['den', 'on', 'main'], ['den-desk', 'on', 'sidecar']]);
  expect(service.screens('hall')).toEqual([]);
  // The page of each screen is told the same list, by its own name.
  for (const page of ['den', 'den-desk']) {
    expect(heard['device-screens:' + page]).toEqual(service.view(page));
    expect(heard['device-screens:' + page].screens).toEqual(service.screens('den'));
  }
  expect(service.screens('den').every(screen => screen.id && screen.name)).toBe(true);
});

it('does not change places while something is loading, and does right after', async () => {
  const loaded = screens.loading('den');
  power = 'on';
  await service.tick();
  expect(sent).toEqual([]);
  expect(screens.pageOf('den')).toBe('den-desk');
  loaded(); loaded();
  await service.tick();
  expect(screens.pageOf('den')).toBe('den');
});

it('lets what is sent meanwhile wait for the main screen to be settled', async () => {
  power = 'on';
  let waited = null;
  const release = screens.release.bind(screens);
  screens.release = id => { waited = screens.settled('den'); release(id); };
  await service.tick();
  await waited;
  expect(screens.settled('den')).toBe(null);
  expect(screens.placeOf('den')).toBe('den~tv');
});

it('lets go of the device when a move breaks off', async () => {
  power = 'on';
  activityService.freeze = () => { throw new Error('broken'); };
  await expect(service.tick()).rejects.toThrow('broken');
  expect(screens.settled('den')).toBe(null);
});

it('ends what plays instead of moving it when something else was sent to the screen that comes on', async () => {
  const release = screens.claim('den~tv');
  power = 'on';
  await service.tick();
  expect(sent.map(([name, id, what]) => [name, id, what].filter(Boolean).join(' '))).toEqual(['transport den~desk stop', 'queue den~desk clear']);
  expect(moves).toEqual([expect.objectContaining({ moveId: expect.any(String), moveTo: 'den' })]);
  expect(screens.pageOf('den')).toBe('den');
  release(); release();
  expect(screens.isClaimed('den~tv')).toBe(false);
});

it('says what keeps the monitor for itself', async () => {
  expect(service.heldBy('den')).toBeNull();
  activityService.current = id => ({ activities: id === 'den~desk' ? [{ id: 'g', schema: 'game.session', contexts: [staysHere('g')] }] : [] });
  expect(service.heldBy('den')).toBe('game.session');
  expect(service.heldBy('hall')).toBeNull();
});
