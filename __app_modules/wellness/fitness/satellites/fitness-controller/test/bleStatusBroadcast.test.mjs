import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildBleStatusFrame, startBleStatusBroadcast } from '../src/bleStatusBroadcast.mjs';

test('the frame names the config source, whether the app config is still pending, and every device', () => {
  const frame = buildBleStatusFrame({
    ble: { deviceSource: 'local-file', getDeviceStatuses: () => [{ equipmentId: 'rope', state: 'scanning' }] },
    configPending: () => true, now: () => Date.parse('2026-12-18T06:05:00Z'),
  });
  assert.deepEqual(frame, {
    topic: 'fitness', source: 'fitness', type: 'ble_device_status', at: '2026-12-18T06:05:00.000Z',
    configSource: 'local-file', configPending: true, devices: [{ equipmentId: 'rope', state: 'scanning' }],
  });
});

test('it sends one frame at once and one per interval until stopped', () => {
  const sent = [];
  let tick;
  let intervalMs;
  const timers = { setInterval: (fn, ms) => { tick = fn; intervalMs = ms; return 1; }, clearInterval: () => { tick = null; } };
  const stop = startBleStatusBroadcast({
    send: (f) => sent.push(f), timers, configPending: () => false,
    ble: { deviceSource: 'app-config', getDeviceStatuses: () => [] },
  });
  assert.equal(intervalMs, 5_000);
  tick(); tick();
  assert.equal(sent.length, 3);
  stop();
  assert.equal(tick, null);
});

test('a send that throws does not stop the next one', () => {
  let calls = 0;
  let tick;
  const timers = { setInterval: (fn) => { tick = fn; return 1; }, clearInterval: () => {} };
  startBleStatusBroadcast({
    send: () => { calls += 1; throw new Error('socket closed'); }, timers, configPending: () => false,
    ble: { deviceSource: 'none', getDeviceStatuses: () => [] },
  });
  tick();
  assert.equal(calls, 2);
});
