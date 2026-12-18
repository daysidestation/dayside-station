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
  child.kill = () => true;
  return child;
}

test('every configured device is reported, watched or not', () => {
  const now = { t: 1000 };
  const m = manager(now);
  assert.deepEqual(m.getDeviceStatuses().map((d) => [d.equipmentId, d.state]), [['ball', 'not-watched'], ['rope', 'not-watched']]);
});

test('a running monitor is scanning until it says connected, and stuck after 20 s of silence', () => {
  const now = { t: 1000 };
  const m = manager(now);
  const proc = {};
  m.activeMonitors.set(BALL.ble, proc);
  m.monitorState.set(BALL.ble, { key: 'ball', process: proc, lastLineAt: 1000, link: 'scanning', restarts: 0 });
  assert.equal(m.getDeviceStatuses()[0].state, 'scanning');
  m.monitorState.get(BALL.ble).link = 'connected';
  assert.equal(m.getDeviceStatuses()[0].state, 'connected');
  now.t = 21_001;
  const ball = m.getDeviceStatuses()[0];
  assert.equal(ball.state, 'stuck');
  assert.equal(ball.silentMs, 20_001);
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
