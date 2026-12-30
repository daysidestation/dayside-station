import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { ANTPlusManager } from '../src/ant.mjs';

function stick(number) {
  const channel = new EventEmitter();
  const started = new Promise(resolve => { channel.answer = resolve; });
  channel.startScanner = () => { channel.asked = true; return started; };
  return { channel, getChannel: () => channel, device: { busNumber: 3, deviceAddress: number, close() {} } };
}

function fixture(t) {
  for (const name of ['log', 'warn', 'error']) t.mock.method(console, name, () => {});
  const manager = new ANTPlusManager(() => {});
  manager.stopHealth = () => {};
  return manager;
}

test('the late answer of a pulled stick does not mark the one that took its place', async t => {
  const manager = fixture(t), pulled = stick(1), good = stick(2);
  const first = manager.setupSensorScanning(pulled, 0, {});
  manager.radios.delete(0); // pulled
  const second = manager.setupSensorScanning(good, 0, {});
  good.channel.answer(true);
  assert.equal(await second, true);
  pulled.channel.answer(false);
  assert.equal(await first, false);
  assert.equal(manager.radios.get(0).snapshot().scanning, true);
});

test('a stick that does not start holds nobody up', async t => {
  const manager = fixture(t), dead = stick(1), good = stick(2);
  manager.setupSensorScanning = ((setup, device, index) => setup.call(manager, device, index, {})).bind(null, manager.setupSensorScanning);
  manager.stopHealth = null; // releasing needs the driver, which this test does without
  manager.devices.set(0, dead).set(1, good);
  const all = manager.scanForAllSensors();
  await new Promise(setImmediate);
  assert.equal(good.channel.asked, true);
  good.channel.answer(true);
  dead.channel.answer(false);
  await all;
});
