// @vitest-environment node
// The TV and the cameras: the TV through the station's own remote control, the
// cameras through the camera app's own service.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SessionControlService } from '#apps/devices/services/SessionControlService.mjs';
import { createCameraServices } from '../../../__app_modules/household/camera/server/composition.mjs';
import { configFor, demoFile, quiet, virtualHouse } from './virtualHouse.mjs';

const TV = 'living-room-tv';
let house; let open; let sent;
beforeEach(async () => {
  open = null; sent = [];
  const control = new SessionControlService({
    transportGateway: {
      validateCommand: () => ({ valid: true, errors: [] }), buildCommand: (command) => command, waitForStateChange: async () => {},
      sendCommand: async (screen, { params }) => { sent.push([screen, params]); return { ok: true }; },
    },
    livenessService: { getLastSnapshot: () => open, onDeviceStateChange() {} }, logger: quiet,
  });
  let last = 0;
  house = await virtualHouse({ screens: () => ({
    stateOf: (id) => control.getSnapshot(id), steer: (id, action, value) => control.transport(id, { action, value, commandId: `c${last += 1}` }),
  }) });
});
afterEach(() => house.close());
const press = (action, values) => house.hardware.run({ device: TV, action, values });
const settle = () => new Promise((done) => setTimeout(done, 5));

it('waits for a browser that shows the TV', () => {
  expect(house.device(TV)).toMatchObject({ connected: false, reading: 'Open /screen/living-room in a browser first' });
  expect(press('stop')).toEqual({ refused: 'nobody_listens' });
});

it('skips a film ahead, pauses it, plays its last seconds and stops it', async () => {
  open = { online: true, snapshot: { state: 'playing', position: 95, currentItem: { title: 'Summer', duration: 330 } } };
  expect(house.device(TV)).toMatchObject({ connected: true, reading: 'Summer, at 1:35 of 5:30' });
  press('skip', { seconds: 60 }); press('pause'); press('play'); press('finish'); press('stop');
  await settle();
  expect(sent).toEqual([[TV, { action: 'seekRel', value: 60 }], [TV, { action: 'pause' }], [TV, { action: 'play' }], [TV, { action: 'seekAbs', value: 325 }], [TV, { action: 'stop' }]]);
  open.snapshot = { state: 'idle', position: 0, currentItem: null };
  expect(house.device(TV).reading).toBe('Nothing is playing');
  press('finish');
  await settle();
  expect(sent).toHaveLength(5);
});

it('rings the bell at the front door for every screen that waits for it', async () => {
  const rung = [];
  house.eventBus.subscribe('doorbell', ({ event, cameraId }) => rung.push([event, cameraId]));
  house.hardware.run({ device: 'camera-front-door', action: 'ring' });
  expect(rung).toEqual([['ring', 'front-door']]);
  const { subscriptions } = demoFile('data/household/screens/living-room.example.yml');
  expect(subscriptions.doorbell).toMatchObject({ on: { event: 'ring' }, response: { overlay: 'camera' } });
});

it('lets somebody come to the front door, and go again', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch');
  const { cameraService } = createCameraServices({ configService: { ...configFor(house.settings), getHouseholdAuth: () => null }, householdId: 'home', stateGateway: house.cameraState, logger: quiet });
  const active = async () => (await cameraService.getDetectionState('front-door')).detections.filter((each) => each.active).map(({ type }) => type);
  expect(await active()).toEqual([]);
  const { running: [visit] } = house.hardware.run({ device: 'camera-front-door', action: 'person' });
  expect(await active()).toEqual(['person']);
  expect((await cameraService.getDetectionState('harbor')).motion).toBe(false);
  house.hardware.stop({ run: visit.id });
  expect(await active()).toEqual([]);
  expect(fetch).not.toHaveBeenCalled();
});
