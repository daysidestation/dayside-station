// Home fitness must not change unless a take holds a sensor. The same input
// goes through the collector as it runs today (no recording directory) and
// through one that has a recording directory but no take.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { ANTPlusManager } from '../src/ant.mjs';
import { BLEManager } from '../src/ble.mjs';
import { createDataPathHealth, createFitnessDataBroadcaster } from '../src/dataPathHealth.mjs';
import { createFitnessAntReceiver } from '../src/fitnessAntRuntime.mjs';
import { createFitnessReceiverControl, createReceiverAcquisitionClient } from '../src/receiverControl.mjs';
import { provisionRecordingGrantControl, publishRecordingReceiverTopology } from '../../../../recording/server/composition.mjs';

const STRAP = 'AA:BB:CC:00:00:01';
const BALL = 'AA:BB:CC:00:00:02';
const ROPE = 'AA:BB:CC:00:00:03';

function fakeSpawn(scripts, children) {
  return (_command, args) => {
    const child = Object.assign(new EventEmitter(), {
      stdout: new EventEmitter(), stderr: new EventEmitter(), kill() { queueMicrotask(() => child.emit('close', null)); },
    });
    scripts.push(args[1]);
    children.push(child);
    return child;
  };
}

/** One ordinary evening: arrivals, rejected values, a lost pulse, BLE devices, a helper restart. */
async function homeSession(t, { control, antManager }) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: 1_800_000_000_000 });
  t.mock.method(performance, 'now', () => Date.now());
  const output = [];
  for (const level of ['log', 'warn', 'error']) {
    t.mock.method(console, level, (...args) => output.push([level, ...args]));
  }
  const events = [];
  const frames = [];
  const scripts = [];
  const children = [];
  const logEvent = (...event) => events.push(event);
  const health = createDataPathHealth({ bootId: 'fixture', now: () => Date.now() });
  const broadcast = createFitnessDataBroadcaster({
    health, openState: 1, homeAdmission: control?.homeAdmission, logEvent,
    getSocket: () => ({ readyState: 1, send(frame, done) { frames.push(JSON.parse(frame)); done(); } }),
  });

  const ant = antManager(broadcast, logEvent);
  const channel = Object.assign(new EventEmitter(), { attach() {}, async startScanner() { return true; } });
  await ant.setupSensorScanning({ getChannel: () => channel }, 0, { FixtureSensor: class {} });
  const step = ms => t.mock.timers.tick(ms);
  const feed = (profile, id, data) => { channel.emit('data', profile, id, data); step(300); };
  channel.emit('detect', 'HR', 101);
  for (let beat = 1; beat < 40; beat += 1) {
    feed('HR', 101, { ComputedHeartRate: 90 + beat, BeatCount: beat });
    feed('CAD', 102, { CalculatedCadence: 80, CumulativeCadenceRevolutionCount: Math.min(beat, 20) });
  }
  feed('HR', 101, { ComputedHeartRate: 250, BeatCount: 41 });
  feed('HR', 101, { ComputedHeartRate: 205, BeatCount: 42 });
  feed('PWR', 104, { InstantaneousPower: 180 });
  for (let beat = 43; beat < 300; beat += 1) feed('HR', 101, { ComputedHeartRate: 0, BeatCount: beat });
  step(700_000);

  const ble = new BLEManager(broadcast, { ...control, logEvent, spawn: fakeSpawn(scripts, children), watchdog: false });
  assert.deepEqual(ble.configureDevices([], { 'fixture-strap': { address: STRAP, type: 'heart_rate' }, 'fixture-broken': {} }), ['fixture-strap']);
  ble.configureDevices([
    { id: 'fixture-rope', name: 'Rope', type: 'jumprope', ble: ROPE },
    { id: 'fixture-ball', name: 'Ball', type: 'punching_ball', ble: BALL },
    { id: 'fixture-strap', name: 'Direct strap', type: 'heart_rate', ble: STRAP },
  ]);
  ble.configureBleUsers([{ user: 'olive', address: 'AA:BB:CC:00:00:11' }, 'wimpy']);
  assert.equal(await ble.startMonitoring('fixture-missing'), false);
  await ble.startAllMonitoring();
  await ble.startHRScan();
  const say = (child, message) => { child.stdout.emit('data', Buffer.from(JSON.stringify(message) + '\n')); step(200); };
  const monitors = children.slice(0, -1);
  const scan = children.at(-1);
  for (const child of monitors) {
    for (const status of ['scanning', 'found', 'connected', 'listening', 'alive']) say(child, { status, name: 'Fixture', message: 'fixture' });
    say(child, { type: 'data', data: [0, 121], timestamp: '2027-01-15T08:00:00.000000' });
    say(child, { status: 'error', message: 'fixture', retry: true });
    say(child, { status: 'fatal', phase: 'connect', consecutive: 3, message: 'fixture' });
    child.stdout.emit('data', Buffer.from('not json\n'));
    child.stderr.emit('data', Buffer.from('fixture stderr'));
  }
  say(scan, { status: 'scanning' });
  say(scan, { status: 'error', message: 'fixture scan error' });
  for (const address of ['AA:BB:CC:00:00:11', 'AA:BB:CC:00:00:12']) {
    say(scan, { status: 'found', address, name: 'Fixture' });
    say(scan, { status: 'listening', address });
    say(scan, { type: 'hr_data', address, data: [0, 133], timestamp: '2027-01-15T08:00:00.000000' });
  }
  scan.stderr.emit('data', Buffer.from('fixture stderr'));
  const statuses = ble.getDeviceStatuses();
  monitors[0]?.emit('close', 1);
  step(60_000);
  await Promise.resolve();
  const spawned = children.length;
  const result = { frames, events, output, statuses, spawned, health: health.snapshot(), status: [ant.getStatus(), ble.getStatus()] };
  await ble.cleanup?.();
  await ant.cleanup();
  t.mock.restoreAll();
  t.mock.timers.reset();
  return { ...result, scripts };
}

const plain = (broadcast, logEvent) => new ANTPlusManager(broadcast, { logEvent });

test('a recording directory without a take leaves frames, credits, health and logs exactly as they are', async t => {
  const root = realpathSync(mkdtempSync('/tmp/off-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  provisionRecordingGrantControl(root);
  await publishRecordingReceiverTopology(root, Buffer.from(JSON.stringify({
    version: 1, collectors: { fixture: { 'ant:0': 'receiver-1', 'ble:hr-scan': 'receiver-2' } },
    sources: { strap: [{ transport: 'ant', deviceId: 101 }, { transport: 'ble', address: STRAP }] },
  })), createReceiverAcquisitionClient(root));

  const today = await homeSession(t, { antManager: plain });
  const control = createFitnessReceiverControl({ root, collectorId: 'fixture' });
  const idle = await homeSession(t, { control, antManager: (broadcast, logEvent) => createFitnessAntReceiver({ receiverControl: control, broadcast, logEvent }) });

  assert.ok(today.frames.length > 80);
  assert.ok(today.events.length > 5);
  const { scripts: _today, ...expected } = today;
  const { scripts: _idle, ...actual } = idle;
  assert.deepEqual(actual, expected);
  assert.deepEqual(control.recordingSampleCounts(), { rejected: 0 });
});

test('without a recording directory the receiver is the ordinary one and the helpers keep local times', async t => {
  const { scripts } = await homeSession(t, { antManager: (broadcast, logEvent) => createFitnessAntReceiver({ broadcast, logEvent }) });
  assert.ok(scripts.length > 1);
  for (const script of scripts) {
    assert.match(script, /datetime\.now\(\)\.isoformat\(\)/);
    assert.doesNotMatch(script, /timezone/);
  }
  assert.throws(() => createFitnessAntReceiver({ mode: 'exact', broadcast() {} }), /private recording receiver/);
});
