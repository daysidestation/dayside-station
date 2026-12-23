import { test } from 'node:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { BLEManager, normalizeDeviceMap, devicesFromEquipment, loadLocalDeviceFile } from '../src/ble.mjs';
import { RenphoJumpropeDecoder } from '../src/decoders/jumprope.mjs';

const ROPE = { id: 'rope_a', name: 'Rope A', type: 'jumprope', ble: 'AA:BB:CC:00:00:01' };

test('equipment with a ble address and a decodable type becomes a monitored device', () => {
  const out = devicesFromEquipment([
    ROPE,
    { id: 'bike_a', type: 'stationary_bike', cadence: 101 },
    { id: 'odd', type: 'toaster', ble: 'AA:BB:CC:00:00:02' },
  ]);
  assert.deepEqual(Object.keys(out), ['rope_a']);
  assert.deepEqual(out.rope_a, {
    name: 'Rope A', address: 'AA:BB:CC:00:00:01',
    characteristic: RenphoJumpropeDecoder.CHARACTERISTIC, type: 'jumprope',
  });
});

test('config may override the decoder characteristic', () => {
  const out = devicesFromEquipment([{ ...ROPE, ble_characteristic: '0000fff1-0000-1000-8000-00805f9b34fb' }]);
  assert.equal(out.rope_a.characteristic, '0000fff1-0000-1000-8000-00805f9b34fb');
});

test('normalizeDeviceMap (local file shape) drops entries without an address or decoder', () => {
  const out = normalizeDeviceMap({
    rope_b: { name: 'Rope B', address: 'AA:BB:CC:00:00:02', type: 'jumprope' },
    no_address: { type: 'jumprope' },
    odd_type: { address: 'AA:BB:CC:00:00:03', type: 'toaster' },
  });
  assert.deepEqual(Object.keys(out), ['rope_b']);
});

test('app config equipment wins over the local file', () => {
  const m = new BLEManager(() => {});
  const keys = m.configureDevices([ROPE], { rope_b: { address: 'AA:BB:CC:00:00:02', type: 'jumprope' } });
  assert.deepEqual(keys, ['rope_a']);
  assert.equal(m.deviceSource, 'app-config');
});

test('local file is used when the app config names no BLE equipment', () => {
  const m = new BLEManager(() => {});
  const keys = m.configureDevices(undefined, { rope_b: { address: 'AA:BB:CC:00:00:02', type: 'jumprope' } });
  assert.deepEqual(keys, ['rope_b']);
  assert.equal(m.deviceSource, 'local-file');
});

test('no configuration means no devices, and starting an unknown key fails', async () => {
  const m = new BLEManager(() => {});
  assert.deepEqual(m.configureDevices([], {}), []);
  assert.equal(m.deviceSource, 'none');
  assert.deepEqual(await m.startAllMonitoring(), {});
  assert.equal(await m.startMonitoring('anything'), false);
});

test('a missing local file reads as empty', () => {
  assert.deepEqual(loadLocalDeviceFile('/nonexistent/ble-devices.json'), {});
});

// 2026-12-18: started on the local file while the server was down; the app's
// devices must take over once the config arrives.
test('adopting the app config later starts the new devices, keeps one already watched (same address) and stops what the app no longer lists', async () => {
  const m = new BLEManager(() => {});
  m.configureDevices(undefined, {
    local_rope: { address: 'AA:BB:CC:00:00:01', type: 'jumprope' },
    old_rope: { address: 'AA:BB:CC:00:00:09', type: 'jumprope' },
  });
  assert.equal(m.deviceSource, 'local-file');
  const started = [];
  const stopped = [];
  m.activeMonitors.set('AA:BB:CC:00:00:01', {});
  m.activeMonitors.set('AA:BB:CC:00:00:09', {});
  m.startMonitoring = async (key) => { started.push(key); return true; };
  m.stopMonitoring = async (address) => { stopped.push(address); m.activeMonitors.delete(address); return true; };
  const keys = await m.adoptAppEquipment([ROPE, { id: 'ball', name: 'Ball', type: 'punching_ball', ble: 'D9:D7:36:E2:D7:C7' }]);
  assert.deepEqual(keys, ['rope_a', 'ball']);
  assert.equal(m.deviceSource, 'app-config');
  assert.deepEqual(stopped, ['AA:BB:CC:00:00:09']);
  assert.deepEqual(started, ['rope_a', 'ball']);
});

test('an app config with no BLE equipment changes nothing', async () => {
  const m = new BLEManager(() => {});
  m.configureDevices(undefined, { local_rope: { address: 'AA:BB:CC:00:00:01', type: 'jumprope' } });
  assert.equal(await m.adoptAppEquipment([]), null);
  assert.equal(m.deviceSource, 'local-file');
});

test('during a take, invalid local entries are diagnosed without configuration identifiers', t => {
  const warn = t.mock.method(console, 'warn', () => {});
  const output = t.mock.method(console, 'log', () => {});
  const selected = { address: 'AA:BB:CC:00:00:04', name: 'fixture-private-label', type: 'fixture-private-profile' };
  const manager = new BLEManager(() => {}, { allowsHome: origin => origin.address !== selected.address });
  assert.deepEqual(manager.configureDevices([], {
    'fixture-private-key': selected,
    'fixture-malformed-key': { type: 'heart_rate' },
    'fixture-malformed-value': { type: 'heart_rate', address: { toString: null } },
    'fixture-healthy': { type: 'heart_rate', address: 'AA:BB:CC:00:00:05' },
  }), ['fixture-healthy']);

  assert.ok(warn.mock.callCount() > 0);
  const diagnostics = JSON.stringify([...warn.mock.calls, ...output.mock.calls].map(call => call.arguments));
  for (const privateValue of ['fixture-private-key', 'fixture-malformed', ...Object.values(selected)]) {
    assert.ok(!diagnostics.includes(privateValue));
  }
  assert.ok(diagnostics.includes('fixture-healthy'));
});

test('during a take, local configuration read and parser warnings contain no input-derived text', t => {
  const directory = mkdtempSync(join(tmpdir(), 'ble-fixture-private-path-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const filename = join(directory, 'ble-devices.json');
  writeFileSync(filename, 'ZZfixtureMalformedContent');

  const warn = t.mock.method(console, 'warn', () => {});
  assert.deepEqual(loadLocalDeviceFile(filename, { redact: true }), {});
  assert.deepEqual(loadLocalDeviceFile(directory, { redact: true }), {});
  assert.equal(warn.mock.callCount(), 2);
  for (const { arguments: args } of warn.mock.calls) {
    assert.equal(args.length, 1);
    assert.doesNotMatch(args[0], /ZZfixture|ble-fixture-private-path/);
  }
});

test('during a take, unresolved monitor keys and scanner configuration user IDs stay out of startup diagnostics', async t => {
  const output = t.mock.method(console, 'log', () => {});
  const error = t.mock.method(console, 'error', () => {});
  const manager = new BLEManager(() => {}, { allowsHome: () => false });
  manager.configureBleUsers(['fixture-private-user']);
  assert.equal(await manager.startMonitoring('fixture-private-key'), false);
  manager._handleHRMessage({ status: 'error', message: 'fixture-private-scanner-error' });
  manager._handleHRMessage({ status: 'found', name: 'fixture-private-unbound-device' });

  const diagnostics = JSON.stringify([...output.mock.calls, ...error.mock.calls].map(call => call.arguments));
  assert.doesNotMatch(diagnostics, /fixture-private-/);
});
