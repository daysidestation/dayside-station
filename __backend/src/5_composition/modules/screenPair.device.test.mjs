import { beforeEach, expect, it, vi } from 'vitest';

vi.mock('#adapters/scheduling/NodeApplicationScheduler.mjs', () => ({ NodeApplicationScheduler: class { every() { return () => {}; } after() { return () => {}; } } }));
import { createScreenPairs } from './screenPair.mjs';
import { DeviceScreens } from '#apps/devices/services/DeviceScreens.mjs';
import { DeviceActivityService } from '#apps/devices/services/DeviceActivityService.mjs';

const screensOf = [{ deviceId: 'den', screens: [
  { id: 'tv', name: 'TV', page: 'den', display: 'tv' }, { id: 'desk', name: 'Desk', page: 'den-desk', display: null }] }];
let power, last, sent, shown, screens, service, activityService, take;

beforeEach(async () => {
  power = 'off'; sent = []; shown = [];
  last = { 'den~desk': { online: true, lastSeenAt: 't', snapshot: { state: 'playing', currentItem: { contentId: 'song:1', title: 'Song' } } } };
  take = { ok: true };
  screens = new DeviceScreens({ list: () => screensOf });
  activityService = new DeviceActivityService({ screens });
  const command = (name, answer = () => ({ ok: true })) => async (id, ...args) => { sent.push([name, id, args[0]?.action ?? args[1]?.op]); shown.push(screens.heardAs('den-desk').includes('den')); return answer(); };
  service = createScreenPairs({ screens, activityService, grants: null, logger: null,
    configService: { getHouseholdAppConfig: () => null }, eventBus: { broadcast() {} },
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
});
