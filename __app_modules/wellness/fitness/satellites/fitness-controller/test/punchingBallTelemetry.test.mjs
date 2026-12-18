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

test('a summary every 60 s while connected, and a final one with the disconnect', () => {
  const r = rig();
  r.tel.onStatus({ status: 'connected' });
  r.feed(frame(524, 7), 0);
  r.advance(SUMMARY_INTERVAL_MS);
  r.tel.tick();
  const [summary] = r.find('fitness.punching_ball.summary');
  assert.equal(summary.data.punches, 1);
  assert.equal(summary.data.final, false);
  assert.equal(summary.data.uptimeMs, SUMMARY_INTERVAL_MS);
  assert.ok(r.lines.some((l) => /summary: 1 punches, 0 missed, 0 bad frames, up 60s/.test(l)));

  r.advance(3_300);
  r.tel.onStatus({ status: 'disconnected', message: 'Device disconnected, will retry...' });
  const disc = r.find('fitness.punching_ball.disconnected')[0];
  assert.equal(disc.data.durationMs, SUMMARY_INTERVAL_MS + 3_300);
  assert.equal(disc.data.reason, 'Device disconnected, will retry...');
  assert.equal(disc.data.punches, 1);
  const summaries = r.find('fitness.punching_ball.summary');
  assert.equal(summaries.at(-1).data.final, true);
  // The open punch window is flushed with the disconnect, not lost.
  assert.equal(r.find('fitness.punching_ball.punch.aggregated').length, 1);
  // No summaries while disconnected.
  r.advance(SUMMARY_INTERVAL_MS);
  r.tel.tick();
  assert.equal(r.find('fitness.punching_ball.summary').length, summaries.length);
});

test('reconnect backoff is logged with its delay', () => {
  const r = rig();
  r.tel.onStatus({ status: 'waiting', message: 'Device not found, waiting...', retry_s: 8 });
  r.tel.onStatus({ status: 'error', message: 'timeout', retry: true, retry_s: 16 });
  const scheduled = r.find('fitness.punching_ball.reconnect_scheduled');
  assert.deepEqual(scheduled.map((e) => e.data.retryS), [8, 16]);
  assert.equal(scheduled[0].data.reason, 'not_found');
  assert.ok(r.lines.some((l) => /not found; next look in 8s/.test(l)));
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
