import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { BLEManager } from '../src/ble.mjs';
import { PunchingBallDecoder } from '../src/decoders/punching_ball.mjs';
import { PunchingBallTelemetry, PUNCH_WINDOW_MS } from '../src/punchingBallTelemetry.mjs';

const BALL = { address: '00:00:00:00:00:01', characteristic: PunchingBallDecoder.CHARACTERISTIC, type: 'punching_ball', name: 'Ball' };
const frame = (counter) => {
  const b = [0xfe, 1, 5, 0xaf, 1, 0x90, 100, counter];
  return [...b, (b.slice(3).reduce((a, x) => a + x, 0) + 0xaf) & 0xff, 0x5a, 0x5a];
};

async function supervised(t) {
  t.mock.method(console, 'log', () => {});
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const children = []; const sent = [];
  const m = new BLEManager((payload) => sent.push(payload), {
    spawn() {
      const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), kill() {} });
      child.say = (line) => child.stdout.emit('data', JSON.stringify(line) + '\n');
      child.punch = (counter) => child.say({ type: 'data', wall_ms: Date.now(), mono_ms: Date.now(), data: frame(counter) });
      children.push(child);
      return child;
    },
    logEvent() {},
  });
  t.after(() => m.cleanup());
  m.knownDevices = { punching_ball: BALL };
  await m.startMonitoring('punching_ball');
  return { m, children, sent, punches: () => sent.filter((p) => p.data?.event === 'punch').map((p) => p.data.punch) };
}

test('hits counted while a monitor is replaced are still counted', async (t) => {
  const { children, sent, punches } = await supervised(t);
  children[0].say({ status: 'connected' });
  children[0].punch(7);
  children[0].say({ status: 'fatal', phase: 'notify', consecutive: 5, message: 'x' });
  t.mock.timers.tick(100);
  children[0].emit('close', 3); // died with the link still up as far as the decoder knew
  assert.equal(sent.at(-1).data.event, 'disconnected');
  t.mock.timers.tick(2000);
  assert.equal(children.length, 2);
  children[1].say({ status: 'connected' });
  children[1].punch(12);
  const last = punches().at(-1);
  assert.equal(last.unseen, 4);
  assert.equal(last.counterReset, false);
  assert.equal(last.afterReconnect, true);
  assert.equal(last.intervalMs, null);
  assert.ok(Date.parse(last.reconnectedAt) > Date.parse(last.disconnectedAt));
});

test('a deliberate stop starts the count afresh', async (t) => {
  const { m, children, punches } = await supervised(t);
  children[0].say({ status: 'connected' });
  children[0].punch(7);
  await m.stopMonitoring(BALL.address);
  await m.startMonitoring('punching_ball');
  children[1].say({ status: 'connected' });
  children[1].punch(12);
  assert.equal(punches().at(-1).unseen, 0);
});

function rig() {
  let now = 1_000_000; const events = [];
  const tel = new PunchingBallTelemetry({ key: 'ball' }, { log() {}, logEvent: (l, name, data) => events.push({ name, data }), now: () => now, timers: false });
  return { tel, step: (ms) => { now += ms; }, windows: () => events.filter((e) => e.name.endsWith('punch.aggregated')).map((e) => e.data) };
}

test('each link attempt leaves one record: signal, setup time, time up, hits, how it ended', () => {
  const { tel, step, windows } = rig();
  tel.onStatus({ status: 'found', rssi: -71 });
  tel.onStatus({ status: 'connecting', attempt: 1 });
  step(900);
  tel.onStatus({ status: 'connected' });
  tel.onResult({ kind: 'punch', force: 400, hitCounter: 1, intervalMs: null, unseen: 0, batteryRaw: 97, checksumOk: true });
  step(2500);
  tel.onStatus({ status: 'disconnected', message: 'gone', link_ms: 2100, reason_code: 8 });
  tel.onStatus({ status: 'error', phase: 'notify', consecutive: 1, message: 'after the drop' }); // same link, not a second record
  tel.onStatus({ status: 'found', rssi: -80 });
  tel.onStatus({ status: 'connecting', attempt: 2 });
  step(400);
  tel.onStatus({ status: 'error', phase: 'connect', consecutive: 1, message: 'failed to discover services', reason_code: 0x3e });
  step(PUNCH_WINDOW_MS);
  tel.tick();
  const { attempts } = windows()[0];
  assert.deepEqual(attempts.map(({ at, ...rest }) => rest), [
    { rssi: -71, setupMs: 900, upMs: 2100, punches: 1, end: 'disconnected', code: 8 },
    { rssi: -80, setupMs: null, upMs: 0, punches: 0, end: 'connect', code: 0x3e },
  ]);
  assert.ok(attempts.every((a) => !Number.isNaN(Date.parse(a.at))));
});

test('a window holding only failed attempts is still sent', () => {
  const { tel, step, windows } = rig();
  tel.onStatus({ status: 'found', rssi: -88 });
  tel.onStatus({ status: 'connecting', attempt: 1 });
  tel.onStatus({ status: 'error', phase: 'connect', consecutive: 1, message: 'x' });
  step(PUNCH_WINDOW_MS);
  tel.tick();
  assert.equal(windows().length, 1);
  assert.equal(windows()[0].attempts[0].code, null);
});
