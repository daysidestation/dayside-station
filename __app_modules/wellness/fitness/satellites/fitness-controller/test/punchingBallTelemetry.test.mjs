import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PunchingBallTelemetry, PUNCH_WINDOW_MS, SUMMARY_INTERVAL_MS } from '../src/punchingBallTelemetry.mjs';
import { PunchingBallDecoder } from '../src/decoders/punching_ball.mjs';
import { BLEManager } from '../src/ble.mjs';

const DEVICE = { key: 'ball_1', name: 'Ball', address: 'AA:BB:CC:00:00:09', type: 'punching_ball' };

function frame(force, counter, battery = 0x64) {
  const b = [0xfe, 0x01, 0x05, 0xaf, (force >> 8) & 0xff, force & 0xff, battery, counter & 0xff];
  return [...b, (b[3] + b[4] + b[5] + b[6] + b[7] + 0xaf) & 0xff, 0x5a, 0x5a];
}

function rig() {
  let t = 1_000_000;
  const lines = [];
  const events = [];
  const tel = new PunchingBallTelemetry(DEVICE, {
    log: (line) => lines.push(line),
    logEvent: (level, event, data) => events.push({ level, event, data }),
    now: () => t,
    timers: false,
  });
  const dec = new PunchingBallDecoder();
  return {
    tel, dec, lines, events,
    advance: (ms) => { t += ms; },
    names: () => events.map((e) => e.event),
    find: (name) => events.filter((e) => e.event === name),
    feed: (bytes, mono) => tel.onResult(dec.processPacket(bytes, { monoMs: mono, wallMs: t })),
  };
}

test('connect, punches, gap, reset, bad frame, battery change: stdout lines and store events', () => {
  const r = rig();
  r.tel.onMonitorStarted();
  r.tel.onStatus({ status: 'found', name: 'FitBos Ball_x', rssi: null, manufacturer_data: { 257: '06' } });
  r.tel.onStatus({ status: 'connecting', attempt: 3 });
  r.tel.onStatus({ status: 'connected' });
  r.feed(frame(524, 7), 0);
  r.feed(frame(352, 8), 450);
  r.feed(frame(279, 64), 900);          // 55 unseen
  r.feed(frame(300, 1), 1500);          // reset
  const bad = frame(300, 2); bad[8] ^= 0xff;
  r.feed(bad, 1600);
  r.feed(frame(300, 2, 90), 2000);      // battery 100 -> 90

  const connected = r.find('fitness.punching_ball.connected')[0];
  assert.equal(connected.data.attempt, 3);
  assert.equal(connected.data.deviceId, 'ball_1');
  assert.equal(connected.data.address, 'AA:BB:CC:00:00:09');
  assert.equal(r.find('fitness.punching_ball.counter_gap')[0].data.missed, 55);
  assert.deepEqual(r.find('fitness.punching_ball.counter_reset')[0].data, { deviceId: 'ball_1', from: 64, to: 1 });
  const rejected = r.find('fitness.punching_ball.frame_rejected')[0];
  assert.equal(rejected.level, 'warn');
  assert.equal(rejected.data.reason, 'checksum');
  assert.match(rejected.data.rawHex, /^fe0105af/);
  assert.deepEqual(r.find('fitness.punching_ball.battery_changed')[0].data, { deviceId: 'ball_1', from: 100, to: 90 });
  assert.ok(r.names().includes('fitness.punching_ball.advertised'));
  assert.ok(r.names().includes('fitness.punching_ball.monitor_started'));

  // Every punch is one compact stdout line.
  const punchLines = r.lines.filter((l) => l.includes(' punch '));
  assert.equal(punchLines.length, 5);
  assert.match(punchLines[1], /force=352 counter=8 gap=450ms ok/);
  assert.ok(r.lines.some((l) => /missed 55/.test(l)));
  assert.ok(r.lines.some((l) => /counter reset 64 -> 1/.test(l)));
  assert.ok(r.lines.some((l) => /bad frame \(checksum\) fe0105af/.test(l)));
  assert.ok(r.lines.some((l) => /battery 100 -> 90/.test(l)));
  assert.ok(r.lines.some((l) => /connected \(attempt 3\)/.test(l)));
});

test('punches reach the store as 30 s aggregated windows carrying every punch', () => {
  const r = rig();
  r.tel.onStatus({ status: 'connected' });
  r.feed(frame(524, 7), 0);
  r.feed(frame(352, 8), 450);
  assert.equal(r.find('fitness.punching_ball.punch.aggregated').length, 0);
  r.advance(PUNCH_WINDOW_MS);
  r.tel.tick();
  const [agg] = r.find('fitness.punching_ball.punch.aggregated');
  assert.equal(agg.level, 'info');
  assert.equal(agg.data.count, 2);
  assert.equal(agg.data.deviceId, 'ball_1');
  assert.deepEqual(agg.data.punches[1], { force: 352, counter: 8, gapMs: 450, missed: 0, battery: 100, ok: true, at: agg.data.punches[1].at });
  r.tel.tick();
  assert.equal(r.find('fitness.punching_ball.punch.aggregated').length, 1, 'an empty window is not sent');
});

test('a link that closes is routine: no store event, no flush, no summary until the ball stays away 60 s', () => {
  const r = rig();
  r.tel.onStatus({ status: 'connecting', attempt: 1 });
  r.tel.onStatus({ status: 'connected' });
  r.feed(frame(524, 7), 0);
  r.advance(3_300);
  r.tel.onStatus({ status: 'disconnected', message: 'Device disconnected, will retry...' });
  assert.equal(r.find('fitness.punching_ball.disconnected').length, 0);
  assert.equal(r.find('fitness.punching_ball.summary').length, 0);
  assert.equal(r.find('fitness.punching_ball.punch.aggregated').length, 0, 'the open window is not flushed by a link close');
  assert.ok(r.lines.some((l) => /link closed after 3s \(Device disconnected, will retry...\); 1 punches on this link/.test(l)));

  // The window closes on its own clock and counts the link.
  r.advance(PUNCH_WINDOW_MS);
  r.tel.tick();
  const [win] = r.find('fitness.punching_ball.punch.aggregated');
  assert.equal(win.data.count, 1);
  assert.deepEqual(win.data.links, { connects: 1, disconnects: 1, linkMs: 3_300 });

  // 60 s without a reconnect ends the episode: one disconnected + final summary.
  r.advance(SUMMARY_INTERVAL_MS);
  r.tel.tick();
  const [disc] = r.find('fitness.punching_ball.disconnected');
  assert.equal(disc.level, 'info');
  assert.equal(disc.data.reason, 'Device disconnected, will retry...');
  assert.equal(disc.data.links, 1);
  assert.equal(disc.data.punches, 1);
  assert.equal(disc.data.durationMs, 3_300);
  const summaries = r.find('fitness.punching_ball.summary');
  assert.equal(summaries.length, 1);
  assert.equal(summaries[0].data.final, true);
  r.advance(SUMMARY_INTERVAL_MS);
  r.tel.tick();
  assert.equal(r.find('fitness.punching_ball.summary').length, 1, 'nothing more while the ball is away');
});

test('sporadic punching (8 links a minute) is about 2 store events a minute', () => {
  const r = rig();
  r.tel.onMonitorStarted();
  let before = 0;
  let counter = 1;
  let mono = 0;
  for (let link = 0; link < 32; link += 1) {          // 4 minutes; count the last 3
    if (link === 8) before = r.events.length;
    r.tel.onStatus({ status: 'found', name: 'FitBos Ball_x', rssi: null, manufacturer_data: {} });
    r.tel.onStatus({ status: 'connecting', attempt: 1 });
    r.tel.onStatus({ status: 'connected' });
    for (let p = 0; p < 2; p += 1) { r.feed(frame(400, counter += 1), mono += 300); r.advance(300); }
    r.advance(2_400);
    r.tel.onStatus({ status: 'disconnected', message: 'idle' });
    r.advance(4_500);
    r.tel.tick();
  }
  const sent = r.events.slice(before);
  const perMinute = sent.length / 3;
  assert.ok(perMinute <= 2.5, `expected about 2 store events a minute, got ${perMinute} (${sent.map((e) => e.event).join(', ')})`);
  const windows = r.find('fitness.punching_ball.punch.aggregated');
  assert.equal(windows.reduce((n, w) => n + w.data.count, 0) + r.tel.pendingPunches(), 64, 'every punch is carried');
  assert.equal(r.find('fitness.punching_ball.connected').length, 1, 'one episode, not one event per link');
  assert.equal(r.lines.filter((l) => / punch /.test(l)).length, 64, 'stdout keeps one line per punch');
});

test('a summary every 60 s while the ball stays connected and idle', () => {
  const r = rig();
  r.tel.onStatus({ status: 'connected' });
  r.feed(frame(524, 7), 0);
  r.advance(PUNCH_WINDOW_MS);
  r.tel.tick();
  r.advance(SUMMARY_INTERVAL_MS);
  r.tel.tick();
  const [summary] = r.find('fitness.punching_ball.summary');
  assert.equal(summary.data.final, false);
  assert.equal(summary.data.punches, 1);
  assert.ok(r.lines.some((l) => /summary: 1 punches, 0 missed, 0 bad frames, up 90s/.test(l)));
  r.tel.stop();
  assert.equal(r.find('fitness.punching_ball.summary').at(-1).data.final, true, 'the monitor stopping closes the episode');
});

test('reconnect backoff is logged while it grows, then still_absent every 10 minutes', () => {
  const r = rig();
  r.tel.onStatus({ status: 'waiting', message: 'Device not found, waiting...', retry_s: 2 });
  r.tel.onStatus({ status: 'error', message: 'timeout', retry: true, retry_s: 3 });
  for (let i = 0; i < 150; i += 1) {                   // ~25 min at the cap
    r.advance(10_000);
    r.tel.onStatus({ status: 'waiting', message: 'Device not found, waiting...', retry_s: 3 });
  }
  const scheduled = r.find('fitness.punching_ball.reconnect_scheduled');
  assert.deepEqual(scheduled.map((e) => e.data.retryS), [2, 3]);
  assert.equal(scheduled[0].data.reason, 'not_found');
  assert.ok(r.lines.some((l) => /not found; next look in 2s/.test(l)));
  const absent = r.find('fitness.punching_ball.still_absent');
  assert.equal(absent.length, 2);
  assert.ok(absent[0].data.absentForMs >= 600_000);
  assert.ok(absent[0].data.misses > 50);
  assert.equal(r.lines.filter((l) => /next look in/.test(l)).length, 2, 'stdout is quiet at the cap too');
  assert.equal(r.lines.filter((l) => /still absent/.test(l)).length, 2);
  // Coming back resets it: the next absence logs its growing backoff again.
  r.tel.onStatus({ status: 'connected' });
  r.tel.onStatus({ status: 'disconnected', message: 'idle' });
  r.tel.onStatus({ status: 'waiting', retry_s: 2 });
  assert.equal(r.find('fitness.punching_ball.reconnect_scheduled').length, 3);
});

test('the BLE manager hands every ball message to its telemetry, undeduplicated', () => {
  const events = [];
  const m = new BLEManager(() => {}, { logEvent: (level, event, data) => events.push(event) });
  const cfg = { ...DEVICE, characteristic: PunchingBallDecoder.CHARACTERISTIC };
  const tel = m.createTelemetry(cfg);
  assert.ok(tel instanceof PunchingBallTelemetry);
  tel.timersEnabled = false;
  m.devices.set(cfg.address, cfg);
  m.telemetry.set(cfg.address, tel);
  const dec = new PunchingBallDecoder();
  m.routeMonitorMessage(cfg.address, { status: 'waiting', retry_s: 2 }, dec);
  m.routeMonitorMessage(cfg.address, { status: 'waiting', retry_s: 4 }, dec);
  m.routeMonitorMessage(cfg.address, { status: 'connected' }, dec);
  m.routeMonitorMessage(cfg.address, { type: 'data', data: frame(500, 1), mono_ms: 1, wall_ms: 1 }, dec);
  assert.equal(events.filter((e) => e === 'fitness.punching_ball.reconnect_scheduled').length, 2);
  assert.ok(events.includes('fitness.punching_ball.connected'));
  tel.stop();
});

test('equipment with a ble address but no decoder is reported, not silently dropped', () => {
  const warnings = [];
  const original = console.warn;
  console.warn = (msg) => warnings.push(String(msg));
  try {
    const m = new BLEManager(() => {}, { logEvent: () => {} });
    m.configureDevices([{ id: 'odd', type: 'toaster', ble: 'AA:BB:CC:00:00:02' }, { id: 'ball_1', type: 'punching_ball', ble: 'AA:BB:CC:00:00:09' }], {});
  } finally {
    console.warn = original;
  }
  assert.ok(warnings.some((w) => /odd/.test(w) && /no decoder/i.test(w)));
});

// 2026-12-18: every scan failed with BlueZ InProgress for ten minutes and
// stdout showed nothing, because a repeated miss is only logged when the
// retry grows. A new kind of error is always logged.
test('a scan error is logged the first time each kind appears, even at the same retry', () => {
  const r = rig();
  r.tel.onMonitorStarted();
  r.tel.onStatus({ status: 'waiting', retry_s: 1 });
  r.tel.onStatus({ status: 'waiting', retry_s: 1 });
  const before = r.lines.length;
  r.tel.onStatus({ status: 'error', message: '[org.bluez.Error.InProgress] Operation already in progress', retry: true, retry_s: 1 });
  r.tel.onStatus({ status: 'error', message: '[org.bluez.Error.InProgress] Operation already in progress', retry: true, retry_s: 1 });
  r.tel.onStatus({ status: 'error', message: 'TimeoutError', retry: true, retry_s: 1 });
  const errorLines = r.lines.slice(before).filter((l) => /error:/.test(l));
  assert.equal(errorLines.length, 2);
  assert.match(errorLines[0], /InProgress/);
  assert.match(errorLines[1], /TimeoutError/);
  assert.equal(r.find('fitness.punching_ball.scan_error').length, 2);
});

test('continuous scanning logs the first miss once, then only still_absent every 10 minutes', () => {
  const r = rig();
  for (let i = 0; i < 90; i += 1) {   // 12 min of 8 s looks
    r.advance(8_000);
    r.tel.onStatus({ status: 'waiting', message: 'Device not seen yet, still scanning...', continuous: true });
  }
  assert.equal(r.lines.filter((l) => /still scanning/.test(l)).length, 1);
  assert.equal(r.find('fitness.punching_ball.reconnect_scheduled').length, 1);
  assert.equal(r.find('fitness.punching_ball.still_absent').length, 1);
});
