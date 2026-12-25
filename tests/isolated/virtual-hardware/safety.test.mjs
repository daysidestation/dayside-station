// @vitest-environment node
// Virtual devices exist in the demo household only, and can reach nothing outside this machine.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAdminRouter } from '#api/v1/routers/admin/index.mjs';
import { createVirtualHardware, staysHere } from '#composition/virtualHardware.mjs';
import { configFor, dataFolder, demoSettings, quiet, virtualHouse } from './virtualHouse.mjs';

const at = '/api/v1/admin/virtual-devices';
const cleanUp = [];
afterEach(async () => { for (const undo of cleanUp.splice(0)) await undo(); vi.restoreAllMocks(); });
const make = ({ marker, settings = demoSettings(), logger = quiet, eventBus = { publishAsClient: vi.fn() } }) => {
  const { dataDir, remove } = dataFolder(marker);
  const layer = createVirtualHardware({ dataDir, configService: configFor(settings), householdId: 'home', eventBus, nameOf: (id) => id, logger });
  cleanUp.push(() => layer?.close(), remove);
  return { layer, dataDir, eventBus };
};
const admin = (layer) => request(express().use(express.json()).use('/api/v1/admin', createAdminRouter({
  virtualDevicesRouter: layer?.createRouter({ checkAuthority: async () => ({ allowed: true }) }), logger: quiet, listManagementService: {}, yamlConfigFileService: {}, appsConfigService: {},
  schedulerAdminService: {}, integrationsQueryService: {}, householdAdminService: {}, adminImageService: {}, adminArtService: { listWorks() {}, patchWork() {} } })));
const answers = async (layer) => {
  const http = admin(layer);
  return Promise.all([http.get(`${at}/state`), http.post(`${at}/run`).send({ device: 'strap-popeye', action: 'wear' }), http.post(`${at}/stop`).send({}),
    http.post(`${at}/next`).send({ run: 'run-1', cue: 0 }), http.post(`${at}/fault`).send({ device: 'strap-popeye' })].map(async (call) => (await call).status));
};

describe('an ordinary household', () => {
  it.each([[null], ['something else'], ['dayside-demo-seed-v2']])('has no virtual devices and no address for them (marker: %s)', async (marker) => {
    const { layer, eventBus } = make({ marker });
    expect(layer).toBeNull();
    expect(await answers(layer)).toEqual([404, 404, 404, 404, 404]);
    expect(eventBus.publishAsClient).not.toHaveBeenCalled();
  });

  it('loses them at the next action when the marker goes away', async () => {
    const { layer, dataDir, eventBus } = make({ marker: 'dayside-demo-seed-v1' });
    expect(await answers(layer)).toEqual([200, 200, 200, 404, 200]);
    const sent = eventBus.publishAsClient.mock.calls.length;
    writeFileSync(path.join(dataDir, 'demo-seed.marker'), 'a real household');
    expect(layer.hardware.run({ device: 'strap-popeye', action: 'wear' })).toMatchObject({ refused: 'not_available' });
    expect(layer.hardware.run({ scene: 'family-race' })).toMatchObject({ refused: 'not_available' });
    expect(layer.hardware.next({ run: 'run-1', cue: 0 })).toMatchObject({ refused: 'not_available' });
    expect(layer.hardware.setFault({ device: 'strap-popeye', fault: 'stale' })).toMatchObject({ refused: 'not_available' });
    expect(eventBus.publishAsClient).toHaveBeenCalledTimes(sent);
  });
});

describe('a demo that points at something real', () => {
  const services = (more) => demoSettings({ services: { ...demoSettings().services, ...more } });
  const cases = {
    'an MQTT broker': () => services({ mqtt: { default: 'mqtt://broker.example.test:1883' } }),
    'Home Assistant': () => services({ homeassistant: { default: 'http://home.example.test:8123' } }),
    'Home Assistant, even on this machine': () => services({ homeassistant: { default: 'http://127.0.0.1:8123' } }),
    'a playback hub': () => services({ playback_hub: { default: 'http://192.0.2.7:8080' } }),
    'a receipt printer': () => demoSettings({ adapters: { thermal_printers: { kitchen: { host: '192.0.2.8', port: 9100 } } } }),
    'a printer for School': () => demoSettings({ school: { printing: { host: '192.0.2.10' } } }),
    'a camera': () => demoSettings({ devices: { devices: { door: { type: 'ip-camera', host: '192.0.2.9' } } } }),
    'a screen, deeper in its settings': () => demoSettings({ devices: { devices: { tv: { device_control: { displays: [{ provider: { host: 'tv.example.test' } }] } } } } }),
  };
  it.each(Object.entries(cases))('refuses to start with %s', (_what, settings) => {
    const logger = { ...quiet, error: vi.fn() };
    const { layer } = make({ marker: 'dayside-demo-seed-v1', settings: settings(), logger });
    expect(Object.keys(layer).sort()).toEqual(['close', 'createRouter']);
    expect(logger.error).toHaveBeenCalledWith('virtual_hardware.refused', expect.objectContaining({ target: expect.any(String) }));
    // The log names the setting, not the address.
    expect(JSON.stringify(logger.error.mock.calls)).not.toMatch(/example\.test|192\.0\.2/);
  });

  it('answers every address with the refusal, and sends nothing', async () => {
    const { layer, eventBus } = make({ marker: 'dayside-demo-seed-v1', settings: services({ homeassistant: { default: 'http://home.example.test:8123' } }) });
    expect(await answers(layer)).toEqual([409, 409, 409, 409, 409]);
    expect(eventBus.publishAsClient).not.toHaveBeenCalled();
  });

  const device = (more) => demoSettings({ devices: { devices: { tv: { type: 'browser', ...more } } } });
  it.each([
    { hostname: 'tv' }, { baseUrl: 'http://192.0.2.4' }, { base_url: 'tv.example.test' }, { broker: 'mosquitto' }, { mqttBroker: 'mosquitto' }, { serial: 'R58M123456' },
    { adb_serial: 'R58M123456' }, { mac: '02:00:00:00:00:01' }, { ipAddress: '192.0.2.4' }, { HOST: 'tv' }, { hosts_seen: ['192.0.2.4'] }, { host: ['tv'] },
    { anything: 'tv.local' }, { anything: 'tv.example.test:8123' }, { anything: '192.0.2.4:5555' }, { anything: 'mqtt://mosquitto' }, { anything: '2001:db8::1' }, { deeper: [{ list: ['ws://192.0.2.4/x'] }] },
  ])('refuses to start with a device that has %j', (more) => { expect(make({ marker: 'dayside-demo-seed-v1', settings: device(more) }).layer.hardware).toBeUndefined(); });

  it('takes no ordinary setting for an address', () => {
    const more = { screen_path: '/screen/living-room', topic: 'screen:living-room-tv', name: 'Living-room TV', at: '07:40', clip: 'front', ownership: 'shared', routes: ['content', 'nutribot'], owner: 'olive', host: '127.0.0.2', urls: ['http://localhost:3111'] };
    expect(make({ marker: 'dayside-demo-seed-v1', settings: device(more) }).layer.hardware).toBeDefined();
  });

  it('refuses the next action when such an address is added while it runs', () => {
    const settings = demoSettings();
    const { layer, eventBus } = make({ marker: 'dayside-demo-seed-v1', settings });
    settings.services.homeassistant = { default: 'http://home.example.test:8123' };
    expect(layer.hardware.run({ device: 'strap-popeye', action: 'wear' })).toMatchObject({ refused: 'not_available' });
    expect(eventBus.publishAsClient).not.toHaveBeenCalled();
  });

  it('knows which addresses stay on this machine', () => {
    for (const here of ['127.0.0.1', '127.0.0.3', 'localhost', 'localhost:9100', 'mqtt://127.0.0.1:1883', 'http://[::1]:80']) expect(staysHere(here), here).toBe(true);
    for (const outside of ['10.0.0.1', '127.0.0.1.example.test', 'localhost.example.test', 'mqtt://mosquitto:1883', 'http://127.0.0.1@example.test', '0.0.0.0', '', null]) {
      expect(staysHere(outside), String(outside)).toBe(false);
    }
  });
});

it('opens no connection, whatever the devices do', async () => {
  const connect = vi.spyOn(net.Socket.prototype, 'connect');
  const fetch = vi.spyOn(globalThis, 'fetch');
  const steer = vi.fn();
  const house = await virtualHouse({ screens: () => ({ stateOf: () => ({ online: true, snapshot: { state: 'playing', position: 10, currentItem: { title: 'Summer', duration: 40 } } }), steer }) });
  cleanUp.push(() => house.close());
  for (const { id, actions } of house.hardware.state().devices) {
    for (const { id: action, values } of actions) house.hardware.run({ device: id, action, values: Object.fromEntries(values.map((value) => [value.id, value.start ?? value.min])) });
  }
  house.clock.pass(16 * 60_000);
  for (const { id, cues } of house.hardware.state().scenes) {
    const { id: run } = house.hardware.run({ scene: id }).running.find(({ scene }) => scene === id);
    for (const cue of cues.keys()) house.hardware.next({ run, cue });
    house.clock.pass(61 * 60_000);
  }
  expect(steer).toHaveBeenCalled();
  for (const { id } of house.hardware.state().sequences) { house.hardware.run({ sequence: id }); house.clock.pass(16 * 60_000); }
  expect(house.of('vibration').length).toBeGreaterThan(0);
  expect(house.of('rider_select').length).toBeGreaterThan(0);
  expect(connect).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

it('has no way into a recording take, which reads only the samples its own collector sends', () => {
  const root = new URL('../../../__backend/src/', import.meta.url);
  const folders = ['1_adapters/virtual-hardware', '3_applications/virtual-hardware', '3_applications/virtual-hardware/kinds'];
  const files = ['4_api/v1/routers/admin/virtualDevices.mjs', '5_composition/virtualHardware.mjs',
    ...folders.flatMap((folder) => readdirSync(new URL(folder, root)).filter((name) => name.endsWith('.mjs')).map((name) => `${folder}/${name}`))];
  expect(files.length).toBeGreaterThan(5);
  for (const file of files) expect(readFileSync(new URL(file, root), 'utf8'), file).not.toMatch(/recording|samples\.sock|node:(net|dgram|http)/i);
});

it('does nothing where the event bus takes no unsigned device messages', async () => {
  const house = await virtualHouse({ busListens: () => false });
  cleanUp.push(() => house.close());
  expect(house.device('strap-popeye').connected).toBe(false);
  expect(house.hardware.run({ device: 'strap-popeye', action: 'wear' })).toEqual({ refused: 'nobody_listens' });
});
