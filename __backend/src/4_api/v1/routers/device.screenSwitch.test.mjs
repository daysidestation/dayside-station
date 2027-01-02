/** On, off and toggle for one screen of a device, through the addresses a remote already uses. */
import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DeviceFleetControlService } from '#apps/devices/services/DeviceFleetControlService.mjs';
import { DeviceScreenControlService } from '#apps/devices/services/DeviceScreenControlService.mjs';
import { ScreenSwitchControlService } from '#apps/devices/services/ScreenSwitchControlService.mjs';
import { ScreenSwitches } from '#apps/devices/services/ScreenSwitches.mjs';
import { createDeviceRouter } from './device.mjs';

const logger = { info() {}, warn() {}, error() {}, debug() {} };
let house, lit, call, device, tablet, saved, overrides, http;

beforeEach(() => {
  house = { big: 'off', side: 'on' }; lit = true; call = false; saved = [];
  device = { getState: async () => ({ power: { displays: house } }), powerOn: vi.fn(async () => ({ ok: true })), powerOff: vi.fn(async () => ({ ok: true })) };
  tablet = { getStatus: async () => ({ screenOn: lit }), setScreen: vi.fn(async () => ({ ok: true })) };
  overrides = { get: () => null, set: vi.fn(), clear: vi.fn() };
  const devices = { get: id => ({ den: device, tablet })[id] ?? null };
  const control = { on_script: 'a', off_script: 'b' };
  const records = { den: { name: 'Den', device_control: { displays: { big: control, side: { ...control, name: 'Side' } } } },
    tablet: { name: 'Tablet', content_control: { provider: 'dayside-android' } } };
  const switches = new ScreenSwitches({ recordOf: id => records[id] ?? null, deviceOf: devices.get, clock: Date,
    screensOf: id => (id === 'den' ? [{ id: 'wall', name: 'Wall', page: 'den', display: 'big' }, { id: 'desk', name: 'Desk', page: 'den-desk', display: null }] : []) });
  const fleetService = new DeviceFleetControlService({ devices, configuration: {}, logger, newCommandId: () => 'c',
    callControl: { hasActive: () => call, forceEnd: async () => { call = false; } },
    activities: { savingControlsOf: () => [{ activityId: 'g', action: 'save' }] },
    sessions: { activity: async place => { saved.push(place); return { ok: true }; } } });
  const screenControl = new DeviceScreenControlService({ devices, holdPolicy: { onMinutes: () => 5 }, screenOverrides: overrides, logger });
  const app = express();
  app.use('/device', createDeviceRouter({ fleetService, logger,
    switchService: new ScreenSwitchControlService({ switches, fleet: fleetService, screenControl, logger, addressOf: () => 'den~wall' }) }));
  http = path => request(app).get('/device/' + path);
});

describe('one screen of a device', () => {
  it('goes on and off by its own id, and nothing else does', async () => {
    expect((await http('den/on?screen=wall')).body).toEqual({ ok: true, action: 'on', screen: { id: 'wall', name: 'Wall' } });
    expect((await http('den/off?screen=side')).body).toEqual({ ok: true, action: 'off', screen: { id: 'side', name: 'Side' } });
    expect([device.powerOn.mock.calls, device.powerOff.mock.calls]).toEqual([[['big']], [['side']]]);
  });

  it('toggles by the state read now', async () => {
    expect((await http('den/toggle?screen=wall')).body.action).toBe('on');
    house.big = 'on';
    expect((await http('den/toggle?screen=wall')).body.action).toBe('off');
    expect(saved).toEqual(['den~wall']);
  });

  it('never toggles on an unknown state', async () => {
    house.big = 'unavailable';
    const answer = await http('den/toggle?screen=wall');
    expect([answer.status, answer.body.code, answer.body.error]).toEqual([409, 'SCREEN_STATE_UNKNOWN', 'It is not known whether Wall is on, so it was not switched']);
    device.getState = async () => { throw new Error('away'); };
    expect((await http('den/toggle?screen=wall')).status).toBe(409);
    expect([device.powerOn.mock.calls.length, device.powerOff.mock.calls.length]).toEqual([0, 0]);
  });

  it('keeps a call on the screen unless forced', async () => {
    call = true; house.big = 'on';
    for (const path of ['den/off?screen=wall', 'den/toggle?screen=wall']) expect((await http(path)).status).toBe(409);
    expect(device.powerOff).not.toHaveBeenCalled();
    expect((await http('den/off?screen=wall&force=true')).body.ok).toBe(true);
  });

  it.each(['desk', 'big', 'den-desk', 'roof', ''])('answers 400 for %j', async (screen) => {
    for (const way of ['on', 'off', 'toggle']) {
      const answer = await http(`den/${way}?screen=${screen}`);
      expect([answer.status, answer.body.code]).toEqual([400, 'SCREEN_UNKNOWN']);
    }
  });
});

describe('a tablet\'s own screen', () => {
  it('is saved before it goes off, and its hold ends', async () => {
    expect((await http('tablet/toggle?screen=screen')).body).toEqual({ ok: true, action: 'off', screen: { id: 'screen', name: 'Tablet' } });
    expect([saved, tablet.setScreen.mock.calls, overrides.clear.mock.calls]).toEqual([['tablet'], [[false]], [['tablet']]]);
  });
  it('is held on for a while when it goes on', async () => {
    lit = false;
    expect((await http('tablet/toggle?screen=screen')).body.action).toBe('on');
    expect(overrides.set).toHaveBeenCalledWith('tablet', 'on', 5);
  });
  it('keeps a call', async () => { call = true; expect((await http('tablet/off?screen=screen')).status).toBe(409); expect(tablet.setScreen).not.toHaveBeenCalled(); });
});
