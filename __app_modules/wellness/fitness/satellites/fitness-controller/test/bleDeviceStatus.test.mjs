import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { BLEManager } from '../src/ble.mjs';

// 2026-12-18: every failure in the chain looked the same on the garage screen
// ("the ball is asleep"). The bridge now says what it is doing about each
// configured device, so a missing monitor reads differently from a sleeping ball.

const BALL = { id: 'ball', name: 'Ball', type: 'punching_ball', ble: 'D9:D7:00:00:00:01' };
const ROPE = { id: 'rope', name: 'Rope', type: 'jumprope', ble: 'AA:BB:CC:00:00:01' };

mock.method(console, 'log', () => {});

function manager(now, opts = {}) {
  const m = new BLEManager(() => {}, { watchdog: false, now: () => now.t, ...opts });
  m.configureDevices([BALL, ROPE], {});
  return m;
}

function fakeChild() {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.killed = [];
  child.kill = (signal = 'SIGTERM') => { child.killed.push(signal); return true; };
  return child;
}

const tick = () => new Promise((r) => setTimeout(r, 5));

test('every configured device is reported, watched or not', () => {
  const now = { t: 1000 };
  const m = manager(now);
  assert.deepEqual(m.getDeviceStatuses().map((d) => [d.equipmentId, d.state]), [['ball', 'not-watched'], ['rope', 'not-watched']]);
});

test('a running monitor is scanning until it says connected, and stuck after 35 s of silence', () => {
  const now = { t: 1000 };
  const m = manager(now);
  const proc = {};
  m.activeMonitors.set(BALL.ble, proc);
  m.monitorState.set(BALL.ble, { key: 'ball', process: proc, lastLineAt: 1000, link: 'scanning', restarts: 0 });
  assert.equal(m.getDeviceStatuses()[0].state, 'scanning');
  m.monitorState.get(BALL.ble).link = 'connected';
  assert.equal(m.getDeviceStatuses()[0].state, 'connected');
  now.t = 36_001;
  const ball = m.getDeviceStatuses()[0];
  assert.equal(ball.state, 'stuck');
  assert.equal(ball.silentMs, 35_001);
});

test('an exited monitor waiting to restart reads as restarting, with its restart count', () => {
  const now = { t: 1000 };
  const m = manager(now);
  m.monitorState.set(BALL.ble, { key: 'ball', process: {}, lastLineAt: 1000, link: 'scanning', restarts: 3 });
  assert.deepEqual(
    (({ state, restarts }) => ({ state, restarts }))(m.getDeviceStatuses()[0]),
    { state: 'restarting', restarts: 3 },
  );
});

test('the link state follows the lines the monitor prints', async () => {
  const now = { t: 1000 };
  const spawned = [];
  const m = manager(now, { spawn: () => { const c = fakeChild(); spawned.push(c); return c; } });
  await m.startMonitoring('ball');
  const say = (msg) => spawned[0].stdout.emit('data', Buffer.from(`${JSON.stringify(msg)}\n`));
  const ballState = () => m.getDeviceStatuses()[0].state;

  assert.equal(ballState(), 'scanning');
  say({ status: 'connected' });
  assert.equal(ballState(), 'connected');
  say({ status: 'alive' });
  assert.equal(ballState(), 'connected');
  say({ status: 'disconnected' });
  assert.equal(ballState(), 'scanning');
  say({ status: 'listening' });
  assert.equal(ballState(), 'connected');
});

test('a monitor waiting out its 30 s connect timeout is still scanning, not stuck', () => {
  const now = { t: 1000 };
  const m = manager(now);
  const proc = {};
  m.activeMonitors.set(BALL.ble, proc);
  m.monitorState.set(BALL.ble, { key: 'ball', process: proc, lastLineAt: 1000, link: 'scanning', restarts: 0 });
  now.t = 1000 + 31_000;
  assert.equal(m.getDeviceStatuses()[0].state, 'scanning');
});

test('a monitor the watchdog has killed reads as restarting before its exit arrives', async () => {
  const now = { t: 1000 };
  const spawned = [];
  const m = manager(now, { spawn: () => { const c = fakeChild(); spawned.push(c); return c; } });
  await m.startMonitoring('ball');
  spawned[0].stdout.emit('data', Buffer.from('{"status":"connected"}\n'));
  now.t = 1000 + 46_000;
  m.checkMonitorHealth();
  assert.deepEqual(spawned[0].killed, ['SIGKILL']);
  assert.equal(m.getDeviceStatuses()[0].state, 'restarting');
});

test('the real lifecycle: exit reads restarting, the respawn reads scanning, a deliberate stop reads not-watched', async () => {
  const now = { t: 1000 };
  const spawned = [];
  const m = manager(now, { respawnDelayMs: 0, spawn: () => { const c = fakeChild(); spawned.push(c); return c; } });
  await m.startMonitoring('ball');
  spawned[0].stdout.emit('data', Buffer.from('{"status":"connected"}\n'));
  assert.equal(m.getDeviceStatuses()[0].state, 'connected');

  spawned[0].emit('close', 1);
  assert.deepEqual((({ state, restarts }) => ({ state, restarts }))(m.getDeviceStatuses()[0]), { state: 'restarting', restarts: 1 });

  await tick();
  assert.equal(spawned.length, 2);
  assert.equal(m.getDeviceStatuses()[0].state, 'scanning');

  await m.stopMonitoring(BALL.ble);
  assert.equal(m.getDeviceStatuses()[0].state, 'not-watched');
});

test('a restart that fails leaves the device not-watched, not restarting forever', async () => {
  const now = { t: 1000 };
  const spawned = [];
  const m = manager(now, {
    respawnDelayMs: 0,
    spawn: () => {
      if (spawned.length) throw new Error('spawn python3 ENOENT');
      const c = fakeChild(); spawned.push(c); return c;
    },
  });
  mock.method(console, 'error', () => {});
  await m.startMonitoring('ball');
  spawned[0].emit('close', 1);
  assert.equal(m.getDeviceStatuses()[0].state, 'restarting');
  await tick();
  assert.equal(m.getDeviceStatuses()[0].state, 'not-watched');
});
