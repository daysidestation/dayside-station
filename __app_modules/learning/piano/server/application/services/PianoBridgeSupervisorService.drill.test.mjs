// @vitest-environment node
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { PianoBridgeSupervisorService, POWER_DRILL_OFF_MS } from './PianoBridgeSupervisorService.mjs';
import { composePianoBridgePush } from '../../domain/bridge/pianoBridgePush.mjs';

const INTERVAL = 30_000;
const OK = { reachable: true, ble: 'CONNECTED', outVerified: true, speaker: true };
const DEAD = { reachable: true, ble: 'CONNECTED', outVerified: false, speaker: true };

/** A supervisor whose plug cycle is recorded, and held open until `release()` when `hold` is set. */
function rig({ power = 'on', plug = true, health = OK, hold = false, cycleResult = { ok: true, unpowered: false, error: null }, activity = { busy: false, known: true, doctorFixing: false, verdict: 'ok', playing: false } } = {}) {
  let t = 1_790_000_000_000;
  const cycles = [];
  const logs = [];
  const pushes = [];
  let release = () => {};
  const log = (level) => (event, data) => logs.push({ level, event, data });
  const state = { activity, health };
  const plugCycle = async (offMs) => {
    cycles.push(offMs);
    if (hold) await new Promise((r) => { release = r; });
    return cycleResult;
  };
  const svc = new PianoBridgeSupervisorService({
    probe: { readHealth: async () => state.health },
    relaunch: async () => ({ ok: true }),
    readPianoPower: power === null ? null : async () => { if (power === 'throw') throw new Error('ha down'); return power; },
    notify: async (push) => { pushes.push(push); },
    compose: composePianoBridgePush,
    scheduler: { every: () => () => {} },
    clock: { now: () => t },
    logger: { debug: log('debug'), info: log('info'), warn: log('warn'), error: log('error') },
    deviceId: 'piano-tablet',
    intervalMs: INTERVAL,
    link: {
      actions: {
        linkCycle: async () => ({ ok: true, error: null }),
        probeEcho: async () => ({ echoed: false, rttMs: null, error: null }),
        activity: async () => state.activity,
      },
      adapter: { describe: () => ({ kind: 'jamcorder', canReset: true }), reset: async () => ({ ok: true, error: null }) },
      plugCycle: plug ? plugCycle : null,
      holdScreen: async () => {},
    },
  });
  const settle = () => new Promise((r) => setImmediate(r));
  const events = (name) => logs.filter((l) => l.event === name);
  return { svc, state, cycles, logs, pushes, events, settle, release: () => release(), advance: (ms) => { t += ms; } };
}

test('power drill: cuts the piano plug long enough for the doctor to see it off, then restores it', async () => {
  const r = rig();
  const res = await r.svc.drillPianoPower('piano-tablet');
  assert.equal(res.ok, true);
  assert.match(res.drillId, /^[0-9a-f]{8}$/);
  assert.equal(res.offMs, POWER_DRILL_OFF_MS);
  assert.ok(POWER_DRILL_OFF_MS > 60_000, 'longer than the doctor\'s minute between checks');
  await r.settle();
  assert.deepEqual(r.cycles, [POWER_DRILL_OFF_MS]);
  const [started] = r.events('piano.drill.power.started');
  assert.deepEqual(started.data, { deviceId: 'piano-tablet', drillId: res.drillId, offMs: POWER_DRILL_OFF_MS });
  const [result] = r.events('piano.drill.power.result');
  assert.equal(result.level, 'info');
  assert.equal(result.data.drillId, res.drillId);
  assert.equal(result.data.ok, true);
  assert.equal(r.pushes.length, 0);
});

test('power drill: answers at once; the cycle runs on after the request', async () => {
  const r = rig({ hold: true });
  const res = await r.svc.drillPianoPower('piano-tablet');
  assert.equal(res.ok, true);
  assert.equal(r.events('piano.drill.power.result').length, 0);
  r.release();
  await r.settle();
  assert.equal(r.events('piano.drill.power.result').length, 1);
});

test('power drill: one at a time', async () => {
  const r = rig({ hold: true });
  assert.equal((await r.svc.drillPianoPower('piano-tablet')).ok, true);
  const second = await r.svc.drillPianoPower('piano-tablet');
  assert.equal(second.ok, false);
  assert.equal(second.code, 'DRILL_BUSY');
  r.release();
  await r.settle();
  assert.equal((await r.svc.drillPianoPower('piano-tablet')).ok, true, 'free again once the cycle ends');
  assert.equal(r.cycles.length, 2);
});

test('power drill: a piano that is switched off cannot be switched on by the plug, so it is refused', async () => {
  const r = rig({ power: 'off' });
  const res = await r.svc.drillPianoPower('piano-tablet');
  assert.equal(res.ok, false);
  assert.equal(res.code, 'DRILL_PIANO_OFF');
  assert.deepEqual(r.cycles, []);
  assert.equal(r.events('piano.drill.power.refused')[0].data.code, 'DRILL_PIANO_OFF');
});

test.each([['unknown'], ['throw'], [null]])('power drill: refuses when the piano power cannot be read (%s)', async (power) => {
  const r = rig({ power });
  const res = await r.svc.drillPianoPower('piano-tablet');
  assert.equal(res.code, 'DRILL_POWER_UNKNOWN');
  assert.deepEqual(r.cycles, []);
});

test('power drill: refused with no plug, or for another device', async () => {
  const noPlug = rig({ plug: false });
  assert.equal((await noPlug.svc.drillPianoPower('piano-tablet')).code, 'DRILL_UNAVAILABLE');
  const other = rig();
  assert.equal((await other.svc.drillPianoPower('shield')).code, 'DRILL_UNAVAILABLE');
  assert.deepEqual(other.cycles, []);
});

test('power drill: never runs while a repair ladder is working', async () => {
  const r = rig({ health: DEAD });
  // The link ladder sees a one-way link and starts on it.
  for (let i = 0; i < 6; i++) { await r.svc.tick(); r.advance(INTERVAL); }
  assert.notEqual(r.svc.linkState().state, 'ok');
  const before = r.cycles.length;
  const res = await r.svc.drillPianoPower('piano-tablet');
  assert.equal(res.code, 'DRILL_BUSY');
  await r.settle();
  assert.equal(r.cycles.length, before, 'the drill cut nothing');
  assert.equal(r.events('piano.drill.power.started').length, 0);
});

test('power drill: a plug that will not come back on is reported at once', async () => {
  const r = rig({ cycleResult: { ok: false, unpowered: true, error: 'turn_on: refused' } });
  const res = await r.svc.drillPianoPower('piano-tablet');
  await r.settle();
  await r.settle();
  const [result] = r.events('piano.drill.power.result');
  assert.equal(result.level, 'error');
  assert.equal(result.data.drillId, res.drillId);
  assert.equal(result.data.unpowered, true);
  assert.equal(r.events('piano.link.instrument-unpowered').length, 1);
});

test.each([
  [{ busy: true, known: true, doctorFixing: false, verdict: 'ok', playing: true }],
  [{ busy: true, known: false, doctorFixing: false, verdict: null, playing: null }],
  [{ busy: false, known: true, doctorFixing: true, verdict: 'ok', playing: false }],
  [{ busy: false, known: true, doctorFixing: false, verdict: 'checking', playing: false }],
])('power drill: refused while the tablet sees the piano in use, unread, or not judged well: %j', async (activity) => {
  const r = rig({ activity });
  const res = await r.svc.drillPianoPower('piano-tablet');
  assert.equal(res.code, 'DRILL_BUSY');
  assert.deepEqual(r.cycles, []);
});

test('power drill: the ladders stand aside while it runs, so no rung cuts across it', async () => {
  const r = rig({ hold: true });
  assert.equal((await r.svc.drillPianoPower('piano-tablet')).ok, true);
  // The piano is off: the link reads one-way and the doctor says nothing useful.
  r.state.activity = { busy: false, known: true, doctorFixing: false, verdict: 'piano-silent' };
  r.state.health = DEAD;
  for (let i = 0; i < 12; i++) { await r.svc.tick(); r.advance(INTERVAL); }
  assert.deepEqual(r.cycles, [POWER_DRILL_OFF_MS], 'only the drill touched the plug');
  assert.equal(r.events('piano.link.attempt').length, 0);
  r.release();
  await r.settle();
});

test('power drill: bytes since the last check alone do not refuse it (the doctor\'s own probe echo lands there)', async () => {
  // Seen live: every idle check reads bytesInSinceLast 6, the previous probe's echo.
  const r = rig({ activity: { busy: true, known: true, doctorFixing: false, verdict: 'ok', playing: false } });
  const res = await r.svc.drillPianoPower('piano-tablet');
  assert.equal(res.ok, true);
  await r.settle();
  assert.deepEqual(r.cycles, [POWER_DRILL_OFF_MS]);
});
