import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { BLEManager } from '../src/ble.mjs';
import { PunchingBallDecoder } from '../src/decoders/punching_ball.mjs';

// 2026-12-18: the ball's monitor process hung inside a BlueZ call at 03:03:27
// and printed nothing again; the bridge never respawned it, so a ball woken at
// 04:37 was never seen. These tests pin the supervision that prevents that.

const BALL = { address: 'AA:BB:CC:00:00:09', characteristic: PunchingBallDecoder.CHARACTERISTIC, type: 'punching_ball', name: 'Punching Ball' };

function fakeChild() {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.killed = [];
  child.kill = (signal = 'SIGTERM') => {
    child.killed.push(signal);
    setImmediate(() => child.emit('close', null));
    return true;
  };
  return child;
}

function managerWithFakeSpawn({ now }) {
  const spawned = [];
  const events = [];
  const m = new BLEManager(() => {}, {
    logEvent: (level, name, data) => events.push({ level, name, data }),
    spawn: () => { const c = fakeChild(); spawned.push(c); return c; },
    now,
    stallMs: 45_000,
    respawnDelayMs: 0,
    watchdog: false,
  });
  m.knownDevices = { punching_ball: { ...BALL } };
  return { m, spawned, events };
}

// The monitor's console lines are noise here (and interleave badly with the
// runner's own stdout framing when a respawn logs between tests).
mock.method(console, 'log', () => {});

const tick = () => new Promise((r) => setTimeout(r, 5));

test('every BlueZ await in the monitor script has a hard timeout, and a connected link sends heartbeats', () => {
  const m = new BLEManager(() => {});
  const script = m.generateMonitorScript(BALL);
  assert.match(script, /asyncio\.wait_for\(self\.scanner\.start\(\)/);
  assert.match(script, /asyncio\.wait_for\(self\.scanner\.stop\(\)/);
  assert.match(script, /asyncio\.wait_for\(client\.connect\(\)/);
  assert.match(script, /asyncio\.wait_for\(client\.start_notify\(/);
  assert.match(script, /"status": "alive"/);
  execFileSync('python3', ['-c', 'import ast,sys; ast.parse(sys.stdin.read())'], { input: script });
});

test('the ball is looked for continuously: no more than a second between scans', () => {
  const m = new BLEManager(() => {});
  const script = m.generateMonitorScript(BALL);
  assert.match(script, /^BACKOFF_MIN_S = 0\.5$/m);
  assert.match(script, /^BACKOFF_MAX_S = 1$/m);
});

test('a monitor that goes silent past the stall limit is killed and respawned', async () => {
  let t = 1_000_000;
  const { m, spawned, events } = managerWithFakeSpawn({ now: () => t });
  assert.equal(await m.startMonitoring('punching_ball'), true);
  assert.equal(spawned.length, 1);

  spawned[0].stdout.emit('data', Buffer.from('{"status": "scanning"}\n'));
  t += 30_000;
  m.checkMonitorHealth();
  assert.deepEqual(spawned[0].killed, [], 'not stalled yet');

  t += 20_000; // 50 s since the last line
  m.checkMonitorHealth();
  assert.deepEqual(spawned[0].killed, ['SIGKILL']);
  await tick(); await tick(); await tick();
  assert.equal(spawned.length, 2, 'a fresh monitor was spawned');
  assert.ok(events.some((e) => e.name === 'fitness.ble.monitor_stalled' && e.data.deviceId === 'punching_ball'));
  assert.ok(events.some((e) => e.name === 'fitness.ble.monitor_restarted' && e.data.deviceId === 'punching_ball'));
});

test('a monitor that exits on its own is respawned', async () => {
  const { m, spawned } = managerWithFakeSpawn({ now: () => 0 });
  await m.startMonitoring('punching_ball');
  spawned[0].emit('close', 1);
  await tick(); await tick();
  assert.equal(spawned.length, 2);
});

test('a deliberate stop is not respawned', async () => {
  const { m, spawned } = managerWithFakeSpawn({ now: () => 0 });
  await m.startMonitoring('punching_ball');
  await m.stopMonitoring(BALL.address);
  await tick(); await tick();
  assert.equal(spawned.length, 1);

  await m.startMonitoring('punching_ball');
  await m.cleanup();
  await tick(); await tick();
  assert.equal(spawned.length, 2);
});

test('heartbeat lines keep a monitor alive and are not routed as statuses', async () => {
  let t = 0;
  const { m, spawned } = managerWithFakeSpawn({ now: () => t });
  await m.startMonitoring('punching_ball');
  const seen = [];
  m.routeMonitorMessage = (addr, msg) => seen.push(msg.status);
  for (let i = 0; i < 10; i += 1) {
    t += 10_000;
    spawned[0].stdout.emit('data', Buffer.from('{"status": "alive"}\n'));
    m.checkMonitorHealth();
  }
  assert.deepEqual(spawned[0].killed, []);
  assert.deepEqual(seen, []);
});

test('a monitor whose scans keep failing exits, so the bridge starts it with a fresh BlueZ connection', () => {
  const m = new BLEManager(() => {});
  const script = m.generateMonitorScript(BALL);
  assert.match(script, /^MAX_CONSECUTIVE_ERRORS = 5$/m);
  assert.match(script, /"status": "fatal"/);
  assert.match(script, /sys\.exit\(3\)/);
  execFileSync('python3', ['-c', 'import ast,sys; ast.parse(sys.stdin.read())'], { input: script });
});

test('a fatal line from the monitor is reported to the log store', async () => {
  const { m, spawned, events } = managerWithFakeSpawn({ now: () => 0 });
  await m.startMonitoring('punching_ball');
  spawned[0].stdout.emit('data', Buffer.from('{"status": "fatal", "message": "5 errors in a row: InProgress"}\n'));
  assert.ok(events.some((e) => e.name === 'fitness.ble.monitor_wedged' && e.data.deviceId === 'punching_ball' && /InProgress/.test(e.data.message)));
});

// The cause of the InProgress wedge was starting and stopping BlueZ discovery
// on every look. Run the real generated script against a fake bleak and count.
const FAKE_BLEAK = fileURLToPath(new URL('./fixtures/fake_bleak', import.meta.url));
function runScript(env, seconds) {
  const m = new BLEManager(() => {});
  const script = m.generateMonitorScript(BALL).replace(/^SCAN_SLICE_S = .*$/m, 'SCAN_SLICE_S = 0.05');
  const out = spawnSync('python3', ['-c', script], {
    env: { ...process.env, PYTHONPATH: FAKE_BLEAK, FAKE_TARGET: BALL.address, ...env },
    timeout: seconds * 1000, encoding: 'utf8',
  });
  return out.stdout.split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

test('while the ball is away, discovery is started once and never stopped between looks', () => {
  const lines = runScript({}, 1.5);
  const waits = lines.filter((l) => l.status === 'waiting');
  assert.ok(waits.length >= 5, `looked ${waits.length} times`);
  assert.ok(waits.every((l) => l.continuous === true));
  assert.equal(lines.filter((l) => l.fake === 'start').length, 1);
  assert.equal(lines.filter((l) => l.fake === 'stop').length, 0);
});

test('discovery stops only to connect, and starts again after the link ends', () => {
  const lines = runScript({ FAKE_SEEN_AFTER_S: '0.1' }, 1.5);
  const order = lines.map((l) => l.fake || l.status);
  const firstFound = order.indexOf('found');
  assert.ok(firstFound > 0, 'the ball was found');
  assert.equal(order[firstFound - 1], 'stop', 'scan stopped right before connecting');
  assert.ok(order.indexOf('start', firstFound) > firstFound, 'scanning resumed after the failed link');
});
