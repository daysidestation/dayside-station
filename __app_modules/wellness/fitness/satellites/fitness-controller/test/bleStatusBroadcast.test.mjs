import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildBleStatusFrame, startBleStatusBroadcast, createBleStatusSender } from '../src/bleStatusBroadcast.mjs';
import { createDataPathHealth } from '../src/dataPathHealth.mjs';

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

// The status frame is a report about the sensors, not a sample. Counted as a
// sample it would advance sourceSeq every 5 s, and the kiosk would read a feed
// with no sensor data as a delivery gap and start stall recovery.
test('a status frame goes out with the boot id and never touches the data-path health', () => {
  const health = createDataPathHealth({ bootId: 'boot-1', now: () => 0 });
  const calls = [];
  for (const k of ['received', 'sent']) {
    const real = health[k];
    health[k] = (...a) => { calls.push(k); return real(...a); };
  }
  const written = [];
  const socket = { readyState: 1, send: (text) => written.push(JSON.parse(text)) };
  const send = createBleStatusSender({ getSocket: () => socket, openState: 1, bootId: 'boot-1' });
  send({ topic: 'fitness', source: 'fitness', type: 'ble_device_status', devices: [] });
  assert.deepEqual(written, [{ topic: 'fitness', source: 'fitness', type: 'ble_device_status', devices: [], bootId: 'boot-1' }]);
  assert.equal('sourceSeq' in written[0], false);
  assert.deepEqual(calls, []);
  assert.equal(health.snapshot().sourceSeq, 0);
});

test('with the socket closed the sender drops the frame', () => {
  const written = [];
  const send = createBleStatusSender({ getSocket: () => ({ readyState: 3, send: (t) => written.push(t) }), openState: 1, bootId: 'b' });
  send({ type: 'ble_device_status' });
  const sendNone = createBleStatusSender({ getSocket: () => null, openState: 1, bootId: 'b' });
  sendNone({ type: 'ble_device_status' });
  assert.deepEqual(written, []);
});
