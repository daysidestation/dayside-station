// @vitest-environment node
import { test, afterEach } from 'vitest';
import assert from 'node:assert/strict';
import { createPianoMidiWake, _resetForTests } from './midi-wake.mjs';
import { getPianoWakeHoldSync, _resetForTests as resetHoldSync } from './wake-hold-sync.mjs';

afterEach(() => { _resetForTests(); resetHoldSync(); });

const TOKEN = 'w'.repeat(40);
function setup(piano, contentControl) {
  const logs = [];
  const log = (level) => (event, data) => logs.push({ level, event, data });
  let bridgeOpts = null;
  const args = {
    deviceService: { get: () => ({ setScreen: async () => ({ ok: true }) }) },
    configService: {
      getHouseholdAppConfig: () => piano,
      getDeviceConfig: () => ({ content_control: contentControl }),
      getHouseholdAuth: () => ({ 'yellow-room-tablet': { token: TOKEN } }),
    },
    logger: { debug: log('debug'), info: log('info'), warn: log('warn'), error: log('error') },
    getScreenOverrideService: () => ({ get: () => null, set: () => ({}) }),
    bridgeFactory: (o) => { bridgeOpts = o; return { start() {}, stop() {}, suppressWakeUntil: async () => {} }; },
  };
  return { args, logs, opts: () => bridgeOpts };
}
const wake = { enabled: true, device_id: 'yellow-room-tablet' };
const android = { provider: 'dayside-android', host: 'tablet.invalid', port: 8780, auth_ref: 'dayside-android' };

test('the control port socket with the token header, relaying through the setting', () => {
  const s = setup({ midi_wake: wake }, android);
  assert.ok(createPianoMidiWake(s.args).pianoMidiWakeService);
  assert.equal(typeof s.opts().onRelayFailed, 'function');
  assert.deepEqual({ ...s.opts(), logger: undefined, onRelayFailed: undefined }, {
    bridgeUrl: 'ws://tablet.invalid:8780/', headers: { 'X-Dayside-Token': TOKEN }, logger: undefined, onRelayFailed: undefined,
  });
  assert.ok(!JSON.stringify(s.logs).includes(TOKEN));
  assert.equal(s.logs.find((l) => l.event === 'piano-midi-wake.created').data.provider, 'dayside-android');
});

test('a tablet whose content control is not the Android app: an error, nothing starts', () => {
  const s = setup({ midi_wake: wake }, { provider: 'adb', host: 'tablet.invalid' });
  assert.equal(createPianoMidiWake(s.args).pianoMidiWakeService, null);
  assert.ok(s.logs.some((l) => l.event === 'piano-midi-wake.provider-mismatch' && l.level === 'error'));
});

// ── the hold reaches the device's own note wake ──
import { PianoMidiWakeService } from '../application/services/PianoMidiWakeService.mjs';
import { PianoMidiBridgeAdapter } from '../adapters/bridge/PianoMidiBridgeAdapter.mjs';

function holdHarness(adapterOptions) {
  const NOW = 1_800_000_000_000;
  const requests = [];
  const fetchImpl = async (url, init = {}) => {
    requests.push({ url, method: init.method, body: init.body ?? null });
    return { ok: true, status: 200, json: async () => ({ ok: true, values: { targetMac: 'kept' } }) };
  };
  const noLog = { debug() {}, info() {}, warn() {}, error() {} };
  const bridge = new PianoMidiBridgeAdapter({ ...adapterOptions, fetchImpl, logger: noLog, now: () => NOW });
  const overrides = new Map();
  const service = new PianoMidiWakeService({
    deviceService: { get: () => ({ setScreen: async () => ({ ok: true }) }) },
    deviceId: 'yellow-room-tablet', bridge, logger: noLog, clock: { now: () => NOW },
    screenOverride: { get: (id) => overrides.get(id) ?? null, set: (id, state) => overrides.set(id, { state }), clear: (id) => overrides.delete(id) },
  });
  return { NOW, requests, service };
}

test('a manual hold sets power.wakeSuppressUntilSec, and waking on purpose clears it', async () => {
  const h = holdHarness({ bridgeUrl: 'ws://tablet.invalid:8780/', headers: { 'X-Dayside-Token': TOKEN } });
  h.service.suppressWakeUntil(h.NOW + 2 * 3_600_000);
  await h.service._relayDone();
  h.service.resumeWake();
  await h.service._relayDone();
  assert.deepEqual(h.requests.map((r) => [r.method, r.url, JSON.parse(r.body)]), [
    ['POST', 'http://tablet.invalid:8780/settings', { key: 'power.wakeSuppressUntilSec', value: 1_800_007_200 }],
    ['POST', 'http://tablet.invalid:8780/settings', { key: 'power.wakeSuppressUntilSec', value: 0 }],
  ]);
});

test('a failed relay arms the shared wake-hold sync the supervisor reconciles', () => {
  const s = setup({ midi_wake: wake }, android);
  createPianoMidiWake(s.args);
  const armed = [];
  const endpoint = { provider: 'dayside-android', httpBase: 'http://tablet.invalid:8780', headers: {} };
  // The supervisor gets the same instance; give it a recorder before the relay fails.
  resetHoldSync();
  const sync = getPianoWakeHoldSync({ endpoint, deviceId: 'yellow-room-tablet', getScreenOverrideService: s.args.getScreenOverrideService, factory: () => ({ relayFailed: () => armed.push(1) }) });
  s.opts().onRelayFailed();
  assert.ok(sync);
  assert.deepEqual(armed, [1]);
});

test('each WebSocket upgrade snapshots current control authority separately from the lifeline', async () => {
  const { resolvePianoBridgeEndpoint } = await import('./bridge-endpoint.mjs');
  const { PianoMidiBridgeAdapter } = await import('../adapters/bridge/PianoMidiBridgeAdapter.mjs');
  let entry = { token: TOKEN };
  const endpoint = resolvePianoBridgeEndpoint({ deviceId: 'test', configService: {
    getDeviceConfig: () => ({ content_control: { provider: 'dayside-android', host: 'tablet.invalid', auth_ref: 'android' } }),
    getHouseholdAuth: () => ({ test: entry }),
  } });
  const upgrades = [];
  class Socket {
    constructor(url, options) { upgrades.push(options.headers); }
    on() {}
    close() {}
  }
  const bridge = new PianoMidiBridgeAdapter({ bridgeUrl: endpoint.wsUrl, headers: endpoint.headers, WebSocketImpl: Socket });
  bridge.start(() => {});
  bridge.stop();
  entry = { controlToken: 'fresh', recoveryToken: 'emergency' };
  bridge.start(() => {});
  bridge.stop();
  assert.deepEqual(upgrades.map(h => h['X-Dayside-Token']), [TOKEN, 'fresh']);
  assert.equal(endpoint.recoveryHeaders['X-Dayside-Token'], 'emergency');
});
