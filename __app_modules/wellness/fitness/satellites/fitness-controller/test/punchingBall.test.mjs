import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { PunchingBallDecoder, decodePunchFrame } from '../src/decoders/punching_ball.mjs';
import { BLEManager, devicesFromEquipment } from '../src/ble.mjs';

// Real frames captured from the ball (counter 7..11).
const hex = (s) => s.split(' ').map((b) => parseInt(b, 16));
const REAL = [
  'fe 01 05 af 02 0c 64 07 d7 5a 5a',
  'fe 01 05 af 01 60 64 08 2b 5a 5a',
  'fe 01 05 af 01 17 64 09 e3 5a 5a',
  'fe 01 05 af 01 47 64 0a 14 5a 5a',
  'fe 01 05 af 02 5b 64 0b 2a 5a 5a',
].map(hex);

/** Build a valid frame for a force and counter (checksum per the protocol). */
function frame(force, counter, battery = 0x64) {
  const b = [0xfe, 0x01, 0x05, 0xaf, (force >> 8) & 0xff, force & 0xff, battery, counter & 0xff];
  const cc = (b[3] + b[4] + b[5] + b[6] + b[7] + 0xaf) & 0xff;
  return [...b, cc, 0x5a, 0x5a];
}

const meta = (monoMs, wallMs = 1_766_000_000_000 + monoMs) => ({ monoMs, wallMs });

test('decodes the five real frames: force, counter, battery, checksum', () => {
  const forces = REAL.map((f) => decodePunchFrame(f));
  assert.deepEqual(forces.map((d) => d.force), [524, 352, 279, 327, 603]);
  assert.deepEqual(forces.map((d) => d.hitCounter), [7, 8, 9, 10, 11]);
  for (const d of forces) {
    assert.equal(d.valid, true);
    assert.equal(d.checksumOk, true);
    assert.equal(d.batteryRaw, 100);
    assert.equal(d.battery, 100);
  }
  assert.equal(forces[0].rawHex, 'fe0105af020c6407d75a5a');
});

test('a bad checksum is rejected but its details are kept', () => {
  const bad = [...REAL[0]];
  bad[8] = 0x00;
  const d = decodePunchFrame(bad);
  assert.equal(d.valid, false);
  assert.equal(d.reason, 'checksum');
  assert.equal(d.checksumOk, false);
  assert.equal(d.force, 524);
  assert.equal(d.checksum, 0x00);
  assert.equal(d.checksumExpected, 0xd7);
});

test('wrong length, start, type or end marker is rejected', () => {
  assert.equal(decodePunchFrame([0xfe, 0x01]).reason, 'length');
  assert.equal(decodePunchFrame([0x00, ...REAL[0].slice(1)]).reason, 'start');
  const wrongType = [...REAL[0]]; wrongType[3] = 0xa0;
  assert.equal(decodePunchFrame(wrongType).reason, 'type');
  const wrongEnd = [...REAL[0]]; wrongEnd[10] = 0x00;
  assert.equal(decodePunchFrame(wrongEnd).reason, 'end');
});

test('a battery byte above 100 is exposed raw only', () => {
  const d = decodePunchFrame(frame(400, 3, 0xc8));
  assert.equal(d.valid, true);
  assert.equal(d.batteryRaw, 200);
  assert.equal(d.battery, null);
});

test('consecutive punches: interval from the monotonic clock, no unseen, sequence numbers', () => {
  const dec = new PunchingBallDecoder();
  const a = dec.processPacket(REAL[0], meta(1000));
  const b = dec.processPacket(REAL[1], meta(1450));
  assert.equal(a.kind, 'punch');
  assert.equal(a.intervalMs, null);
  assert.equal(a.unseen, 0);
  assert.equal(b.intervalMs, 450);
  assert.equal(b.unseen, 0);
  assert.equal(b.counterReset, false);
  assert.equal(b.seq, a.seq + 1);
  assert.equal(b.receivedAtMono, 1450);
  assert.equal(typeof b.receivedAt, 'string');
});

test('a forward counter jump is unseen punches, recorded, never an error', () => {
  const dec = new PunchingBallDecoder();
  dec.processPacket(frame(300, 11), meta(0));
  const p = dec.processPacket(frame(500, 64), meta(60_000));
  assert.equal(p.kind, 'punch');
  assert.equal(p.unseen, 52);
  assert.equal(p.counterReset, false);
  assert.equal(dec.stats.unseenPunches, 52);
  // A single dropped frame is one unseen punch.
  const q = dec.processPacket(frame(500, 66), meta(61_000));
  assert.equal(q.unseen, 1);
  assert.equal(dec.stats.unseenPunches, 53);
});

test('the 8-bit counter wraps 255 -> 0 without unseen or reset', () => {
  const dec = new PunchingBallDecoder();
  dec.processPacket(frame(300, 254), meta(0));
  dec.processPacket(frame(300, 255), meta(500));
  const p = dec.processPacket(frame(300, 0), meta(1000));
  assert.equal(p.unseen, 0);
  assert.equal(p.counterReset, false);
  const q = dec.processPacket(frame(300, 2), meta(1500));
  assert.equal(q.unseen, 1);
});

test('a counter that goes backwards is a ball restart', () => {
  const dec = new PunchingBallDecoder();
  dec.processPacket(frame(300, 40), meta(0));
  const p = dec.processPacket(frame(300, 5), meta(5000));
  assert.equal(p.counterReset, true);
  // The restarted count shows how many punches went by unseen: 1..4.
  assert.equal(p.unseen, 4);
  assert.equal(dec.stats.unseenPunches, 4);
  assert.equal(p.previousCounter, 40);
  assert.equal(dec.stats.counterResets, 1);
});

test('a repeated counter is a duplicate notification and is not a punch', () => {
  const dec = new PunchingBallDecoder();
  dec.processPacket(REAL[0], meta(0));
  const dup = dec.processPacket(REAL[0], meta(20));
  assert.equal(dup.kind, 'duplicate');
  assert.equal(dec.stats.duplicates, 1);
  assert.equal(dec.stats.punches, 1);
});

test('a rejected frame is reported (kind reject) and does not move the counter', () => {
  const dec = new PunchingBallDecoder();
  dec.processPacket(REAL[0], meta(0));
  const bad = [...REAL[1]]; bad[8] ^= 0xff;
  const r = dec.processPacket(bad, meta(100));
  assert.equal(r.kind, 'reject');
  assert.equal(r.reason, 'checksum');
  const next = dec.processPacket(REAL[1], meta(200));
  assert.equal(next.unseen, 0);
  assert.equal(dec.stats.rejected, 1);
});

test('the first punch after a reconnect is marked, and the link events are counted', () => {
  const dec = new PunchingBallDecoder();
  assert.equal(dec.onStatus({ status: 'connected' }).reconnect, false);
  dec.processPacket(REAL[0], meta(0));
  // The ball drops the link by itself a few seconds after the last punch.
  assert.equal(dec.onStatus({ status: 'disconnected' }).event, 'disconnected');
  assert.equal(dec.onStatus({ status: 'disconnected' }), null);
  assert.equal(dec.onStatus({ status: 'connected' }).reconnect, true);
  const p = dec.processPacket(REAL[1], meta(9000));
  assert.equal(p.afterReconnect, true);
  assert.equal(p.intervalMs, null);
  assert.equal(dec.stats.connects, 1);
  assert.equal(dec.stats.disconnects, 1);
  assert.equal(dec.stats.reconnects, 1);
});

// 2026-12-18 18:38: a punch made while the link is down arrives only once it
// is back up, late. The frame says when the link dropped and came back, so
// the game can leave the outage out of the rally's gap.
test('the first punch after a reconnect carries when the link dropped and came back (the link events\' own times)', () => {
  const dec = new PunchingBallDecoder();
  dec.onStatus({ status: 'connected' });
  const first = dec.processPacket(frame(400, 1), meta(0));
  assert.equal(first.disconnectedAt, null);
  assert.equal(first.reconnectedAt, null);
  const drop = dec.onStatus({ status: 'disconnected' });
  const up = dec.onStatus({ status: 'connected' });
  const late = dec.processPacket(frame(400, 2), meta(2200));
  assert.equal(late.afterReconnect, true);
  assert.equal(late.disconnectedAt, drop.at);
  assert.equal(late.reconnectedAt, up.at);
  const next = dec.processPacket(frame(400, 3), meta(2600));
  assert.equal(next.disconnectedAt, null);
  assert.equal(next.reconnectedAt, null);
  // Two outages before the next punch: the later one, as the link was up in between.
  dec.onStatus({ status: 'disconnected', wall_ms: 1_766_000_003_000 });
  dec.onStatus({ status: 'connected', wall_ms: 1_766_000_003_500 });
  const second = dec.onStatus({ status: 'disconnected', wall_ms: 1_766_000_004_000 });
  assert.equal(second.at, new Date(1_766_000_004_000).toISOString());
  const secondUp = dec.onStatus({ status: 'connected', wall_ms: 1_766_000_004_900 });
  const p4 = dec.processPacket(frame(400, 4), meta(5000));
  assert.equal(p4.disconnectedAt, second.at);
  assert.equal(p4.reconnectedAt, secondUp.at);
  // An error that takes the link down counts as a drop too.
  const err = dec.onStatus({ status: 'error', message: 'boom', wall_ms: 1_766_000_006_000 });
  const errUp = dec.onStatus({ status: 'connected', wall_ms: 1_766_000_006_700 });
  const p5 = dec.processPacket(frame(400, 5), meta(7000));
  assert.equal(p5.disconnectedAt, err.at);
  assert.equal(p5.reconnectedAt, errUp.at);
});

test('websocket payloads name the equipment id, never the address', () => {
  const dec = new PunchingBallDecoder();
  const device = { key: 'ball_1', name: 'Ball', address: 'AA:BB:CC:00:00:09', type: 'punching_ball' };
  dec.processPacket(REAL[0], meta(0));
  const msg = dec.formatForWebSocket(device);
  assert.equal(msg.topic, 'fitness');
  assert.equal(msg.source, 'fitness');
  assert.equal(msg.type, 'ble_punching_ball');
  assert.equal(msg.deviceId, 'ball_1');
  assert.equal(msg.equipmentId, 'ball_1');
  assert.equal(msg.data.event, 'punch');
  assert.equal(msg.data.punch.force, 524);
  assert.equal(msg.data.punch.rawHex, 'fe0105af020c6407d75a5a');
  assert.ok(!JSON.stringify(msg).includes('AA:BB:CC'));
  const status = dec.onStatus({ status: 'found', rssi: null, manufacturer_data: { 257: '06' }, name: 'X' });
  const statusMsg = dec.formatStatusForWebSocket(device, status);
  assert.equal(statusMsg.data.event, 'advertisement');
  assert.equal(statusMsg.data.rssi, null);
  assert.deepEqual(statusMsg.data.manufacturerData, { '0x0101': '06' });
  assert.equal(statusMsg.data.link.connects, 0);
  assert.ok(!JSON.stringify(statusMsg).includes('AA:BB:CC'));
});

test('ble config: a punching_ball equipment entry becomes a monitored device', () => {
  const out = devicesFromEquipment([{ id: 'ball_1', name: 'Ball', type: 'punching_ball', ble: 'AA:BB:CC:00:00:09' }]);
  assert.equal(out.ball_1.characteristic, PunchingBallDecoder.CHARACTERISTIC);
  assert.equal(out.ball_1.type, 'punching_ball');
});

test('the BLE manager broadcasts punch and link events for the ball', () => {
  const sent = [];
  const m = new BLEManager((msg) => sent.push(msg));
  const cfg = { key: 'ball_1', name: 'Ball', address: 'AA:BB:CC:00:00:09', type: 'punching_ball', characteristic: PunchingBallDecoder.CHARACTERISTIC };
  m.devices.set(cfg.address, cfg);
  const dec = new PunchingBallDecoder();
  m.handleMessage(cfg.address, { status: 'connected' }, dec);
  m.handleMessage(cfg.address, { type: 'data', data: REAL[0], mono_ms: 10, wall_ms: 1_766_000_000_000 }, dec);
  m.handleMessage(cfg.address, { type: 'data', data: REAL[0], mono_ms: 20, wall_ms: 1_766_000_000_010 }, dec);
  m.handleMessage(cfg.address, { status: 'disconnected', message: 'x' }, dec);
  assert.deepEqual(sent.map((s) => s.data.event), ['connected', 'punch', 'duplicate', 'disconnected']);
  assert.equal(sent[1].data.punch.receivedAtMono, 10);
});

test('the generated monitor script is valid Python and never writes to the ball', () => {
  const m = new BLEManager(() => {});
  const script = m.generateMonitorScript({ address: 'AA:BB:CC:00:00:09', characteristic: PunchingBallDecoder.CHARACTERISTIC, type: 'punching_ball' });
  assert.ok(!/write_gatt_char/.test(script));
  assert.match(script, /BleakScanner\(detection_callback=/);
  assert.match(script, /"status": "connecting", "attempt": attempt/);
  execFileSync('python3', ['-c', 'import ast,sys; ast.parse(sys.stdin.read())'], { input: script });
});

test('reconnect pacing is per type: the ball looks again within a second and keeps no BlueZ cache step', () => {
  const m = new BLEManager(() => {});
  const ball = m.generateMonitorScript({ address: 'AA:BB:CC:00:00:09', characteristic: PunchingBallDecoder.CHARACTERISTIC, type: 'punching_ball' });
  assert.match(ball, /^BACKOFF_MIN_S = 0\.5$/m);
  assert.match(ball, /^BACKOFF_MAX_S = 1$/m);
  assert.match(ball, /^CLEAR_BLUEZ_CACHE = False$/m);
});

test('reconnect pacing for the jump rope is unchanged: a fixed 5 s wait and the BlueZ cache step', () => {
  const m = new BLEManager(() => {});
  const rope = m.generateMonitorScript({ address: 'AA:BB:CC:00:00:01', characteristic: '00005303-0000-0041-4c50-574953450000', type: 'jumprope' });
  assert.match(rope, /^BACKOFF_MIN_S = 5$/m);
  assert.match(rope, /^BACKOFF_MAX_S = 5$/m);
  assert.match(rope, /^CLEAR_BLUEZ_CACHE = True$/m);
  execFileSync('python3', ['-c', 'import ast,sys; ast.parse(sys.stdin.read())'], { input: rope });
});

// Second live capture: the ball restarted its count (76 -> 16) after sleeping.
const RESTART = [
  'fe 01 05 af 01 8a 64 10 5d 5a 5a',
  'fe 01 05 af 01 25 64 11 f9 5a 5a',
  'fe 01 05 af 01 25 64 12 fa 5a 5a',
  'fe 01 05 af 01 29 64 13 ff 5a 5a',
  'fe 01 05 af 01 94 64 14 6b 5a 5a',
  'fe 01 05 af 01 5a 64 15 32 5a 5a',
  'fe 01 05 af 01 81 64 16 5a 5a 5a',
].map(hex);

test('real restart capture: 76 -> 16 is a counter reset, then a steady run', () => {
  const dec = new PunchingBallDecoder();
  dec.processPacket(frame(500, 76), meta(0));
  const results = RESTART.map((f, i) => dec.processPacket(f, meta(10_000 + i * 700)));
  assert.equal(results[0].counterReset, true);
  assert.equal(results[0].previousCounter, 76);
  assert.equal(results[0].unseen, 15);
  assert.deepEqual(results.map((r) => r.kind), Array(7).fill('punch'));
  assert.deepEqual(results.slice(1).map((r) => r.unseen), [0, 0, 0, 0, 0, 0]);
  assert.deepEqual(results.map((r) => r.hitCounter), [16, 17, 18, 19, 20, 21, 22]);
  assert.deepEqual(results.map((r) => r.force), [394, 293, 293, 297, 404, 346, 385]);
  assert.equal(dec.stats.counterResets, 1);
});

test('a checksum equal to the end marker (0x5a) parses by fixed length', () => {
  const d = decodePunchFrame(RESTART[6]);
  assert.equal(d.checksum, 0x5a);
  assert.equal(d.valid, true);
  assert.equal(d.force, 385);
});

test('bursts of 2 with an unseen wake punch: a repeated counter after a reconnect is a new count, not a duplicate', () => {
  // The ball restarts its count when it wakes. The punch that wakes it (1)
  // lands before the link is up, so each burst shows only counter 2.
  const dec = new PunchingBallDecoder();
  const results = [];
  for (let burst = 0; burst < 3; burst += 1) {
    dec.onStatus({ status: 'connected' });
    results.push(dec.processPacket(frame(400 + burst, 2), meta(burst * 10_000)));
    dec.onStatus({ status: 'disconnected' });
  }
  assert.deepEqual(results.map((r) => r.kind), ['punch', 'punch', 'punch']);
  assert.deepEqual(results.map((r) => r.counterReset), [false, true, true]);
  assert.deepEqual(results.slice(1).map((r) => r.unseen), [1, 1]);
  assert.equal(dec.stats.punches, 3);
  assert.equal(dec.stats.duplicates, 0);
  // Within one link a repeated counter is still a duplicate notification.
  dec.onStatus({ status: 'connected' });
  dec.processPacket(frame(500, 2), meta(40_000));
  assert.equal(dec.processPacket(frame(500, 2), meta(40_020)).kind, 'duplicate');
});
