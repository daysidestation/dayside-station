import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { ANTPlusManager } from '../src/ant.mjs';

// Presence and radio-gap events have their own suite (antSignalLog.test.mjs).
const SIGNAL_EVENTS = new Set(['fitness.ant.sensor_up', 'fitness.ant.sensor_down', 'fitness.ant.radio_gaps']);

async function fixture(t) {
  const events = [];
  const validSamples = [];
  const channel = new EventEmitter();
  channel.startScanner = async () => {};
  const manager = new ANTPlusManager(packet => {
    if (Number.isFinite(packet.data.ComputedHeartRate)) validSamples.push(packet.data.ComputedHeartRate);
  }, { logEvent: (_, name, fields) => { if (!SIGNAL_EVENTS.has(name)) events.push({ name, ...fields }); } });
  await manager.setupSensorScanning({ getChannel: () => channel }, 0, {});
  assert.equal(channel.listenerCount('data'), 1);
  let now = 100000;
  t.mock.method(Date, 'now', () => now);
  return { manager, events, validSamples, advance(ms) { now += ms; t.mock.timers.tick(ms); }, send(id, hr) {
    now += 100;
    channel.emit('data', 'HR', id, { ComputedHeartRate: hr });
  }};
}

test('zero run', async t => {
  const { manager, events, validSamples, send } = await fixture(t);
  for (const [id, count] of [22,17,7,6].entries()) {
    for (let i = 0; i < count; i++) send(id, 0);
  }
  await manager.cleanup();
  assert.equal(validSamples.length, 0);
  const counts = events.filter(e => e.name === 'fitness.ant.hr_missing').map(e => e.count);
  assert.equal(counts.reduce((a,b) => a+b, 0), 52);
  assert.deepEqual(counts, [22,17,7,6]);
});

test('recovery', async t => {
  const { manager, events, validSamples, send } = await fixture(t);
  const spike = t.mock.method(manager._hrSpikeGate, 'gate');
  send(1, 0);
  assert.equal(spike.mock.callCount(), 0);
  send(1, 110);
  send(1, -1);
  send(1, 231);
  assert.deepEqual(validSamples, [110]);
  assert.deepEqual(events.map(e => e.name), ['fitness.ant.hr_missing', 'fitness.ant.hr_range_rejected', 'fitness.ant.hr_range_rejected']);
  await manager.cleanup();
});

test('zeros preserve the timestamp of the last accepted pulse', async t => {
  const { manager, events, validSamples, send } = await fixture(t);
  send(1, 110);
  const acceptedAt = Date.now();
  send(1, 0);
  send(1, 0);
  send(1, 0);
  send(1, 160);
  const held = events.find(event => event.name === 'fitness.ant.hr_spike_held');
  assert.equal(held.previousHr, 110);
  assert.equal(held.previousAgeMs, 400);
  assert.equal(Date.now() - held.previousAgeMs, acceptedAt);
  assert.deepEqual(validSamples, [110]);
  await manager.cleanup();
});

test('presence sweep flushes a minute of continuous loss while the device remains present', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const { manager, events, send, advance } = await fixture(t);
  manager.startPresenceSweep();
  send(1, 0);
  for (let i = 0; i < 11; i++) {
    advance(5000);
    send(1, 0);
  }
  assert.equal(events.length, 0);
  advance(5000);
  assert.equal(manager._presence.size, 1);
  assert.equal(events[0].durationMs, 61100);
  assert.equal(events[0].count, 12);
  await manager.cleanup();
  assert.equal(events.length, 1);
});

test('presence loss flushes missing pulses before the minute and only once', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const { manager, events, send, advance } = await fixture(t);
  manager.startPresenceSweep();
  send(1, 0);
  advance(5000);
  assert.equal(events.length, 0);
  advance(5000);
  assert.equal(manager._presence.size, 0);
  assert.equal(events[0].durationMs, 10000);
  assert.equal(events[0].count, 1);
  await manager.cleanup();
  assert.equal(events.length, 1);
});
