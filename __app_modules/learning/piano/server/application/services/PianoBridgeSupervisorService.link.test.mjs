// @vitest-environment node
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { PianoBridgeSupervisorService } from './PianoBridgeSupervisorService.mjs';
import { composePianoBridgePush } from '../../domain/bridge/pianoBridgePush.mjs';
import { PianoBridgeLinkActionsAdapter } from '../../adapters/bridge/PianoBridgeLinkActionsAdapter.mjs';

const INTERVAL = 30_000;
const DEAD = { reachable: true, ble: 'CONNECTED', outVerified: false };
const OK = { reachable: true, ble: 'CONNECTED', outVerified: true };

/**
 * A supervisor with link recovery. `fixAt` names the action after which the echo
 * comes back (null = nothing fixes it).
 */
function rig({ fixAt = null, canReset = true, plug = true, busy = false, power = 'on', echo = undefined, doctorFixing = false, drift = [], verdict = null, activity = null, policy = undefined, adapterPlug = false, queryLogs = undefined } = {}) {
  let t = 1_790_000_000_000;
  const state = { health: DEAD, power, busy, fixed: false, doctorFixing, drift, verdict, fixedByConfig: fixAt === 'configRestore' };
  const calls = [];
  const pushes = [];
  const logs = [];
  const log = (level) => (event, data) => logs.push({ level, event, data });
  const done = (action) => { calls.push(action); if (action === fixAt) state.fixed = true; };
  const svc = new PianoBridgeSupervisorService({
    probe: { readHealth: async () => (state.fixed ? OK : state.health) },
    relaunch: async () => ({ ok: true }),
    readPianoPower: async () => state.power,
    notify: async (push) => { pushes.push(push); },
    compose: composePianoBridgePush,
    scheduler: { every: () => () => {} },
    clock: { now: () => t },
    logger: { debug: log('debug'), info: log('info'), warn: log('warn'), error: log('error') },
    deviceId: 'yellow-room-tablet',
    location: 'Yellow Room',
    timezone: 'America/Los_Angeles',
    intervalMs: INTERVAL,
    oneWayAlertAfterMs: 60_000,
    link: {
      actions: {
        linkCycle: async () => { done('linkCycle'); return { ok: true, error: null }; },
        probeEcho: async () => (echo !== undefined ? echo : { echoed: state.fixed, rttMs: state.fixed ? 30 : null, error: null }),
        activity: activity ?? (async () => ({ busy: state.busy, known: true, doctorFixing: state.doctorFixing, verdict: state.verdict, adapterDown: state.verdict && state.verdict === HUNG.verdict })),
        linkConfig: async () => ({ known: true, drift: state.drift }),
        restoreLinkConfig: async (d) => {
          calls.push(`restore:${d.map((x) => x.key).join(',')}`);
          state.drift = [];
          if (state.fixedByConfig) state.fixed = true;
          return { ok: true, error: null };
        },
      },
      adapter: {
        describe: () => ({ kind: canReset ? 'jamcorder' : 'widi', canReset }),
        reset: async () => { done('adapterReset'); return { ok: true, error: null, ms: 20_000 }; },
      },
      plugCycle: plug ? async () => { done('instrumentPower'); return { ok: true, error: null }; } : null,
      holdScreen: async () => {},
      adapterPlugCycle: adapterPlug ? async () => { done('adapterPower'); return { ok: true, error: null }; } : null,
      queryLogs,
      policy,
    },
  });
  const step = async (n = 1) => { for (let i = 0; i < n; i++) { await svc.tick(); t += INTERVAL; } };
  const events = (name) => logs.filter((l) => l.event === name);
  return { svc, state, calls, pushes, logs, step, events };
}

test('link: a one-way link is repaired by the first rung, and nobody is paged', async () => {
  const r = rig({ fixAt: 'linkCycle' });
  await r.step(6);
  assert.deepEqual(r.calls, ['linkCycle']);
  assert.equal(r.events('piano.link.recovered').length, 1);
  assert.equal(r.events('piano.link.recovered')[0].data.rung, 1);
  assert.equal(r.pushes.length, 0);
  assert.equal(r.svc.linkState().state, 'ok');
});

test('link: escalates to the adapter reset when the link cycle does not help', async () => {
  const r = rig({ fixAt: 'adapterReset' });
  await r.step(10);
  assert.deepEqual(r.calls, ['linkCycle', 'adapterReset']);
  assert.equal(r.events('piano.link.recovered')[0].data.rung, 2);
  assert.equal(r.pushes.length, 0, 'the old 1-minute one-way alarm does not fire while the ladder works');
});

test('link: power-cycles the instrument last, then pages once with the give-up wording', async () => {
  const r = rig();
  await r.step(20);
  assert.deepEqual(r.calls, ['linkCycle', 'adapterReset', 'instrumentPower']);
  assert.equal(r.events('piano.link.gave-up').length, 1);
  assert.equal(r.pushes.length, 1);
  assert.match(r.pushes[0].message, /automatic repairs did not bring it back/);
});

test('link: an adapter that cannot reset is skipped and logged', async () => {
  const r = rig({ canReset: false, fixAt: 'instrumentPower' });
  await r.step(12);
  assert.deepEqual(r.calls, ['linkCycle', 'instrumentPower']);
  const skipped = r.events('piano.link.rung-skipped');
  assert.equal(skipped.length, 1);
  assert.equal(skipped[0].data.reason, 'adapter-cannot-reset');
});

test('link: a stale "false" on /status is checked with a fresh echo before anything runs', async () => {
  const r = rig({ echo: { echoed: true, rttMs: 40, error: null } });
  await r.step(6);
  assert.deepEqual(r.calls, []);
  assert.equal(r.events('piano.link.one-way').length, 0);
});

test('link: an instrument that is off is not a fault', async () => {
  const r = rig({ power: 'off' });
  await r.step(6);
  assert.deepEqual(r.calls, []);
  assert.equal(r.pushes.length, 0);
});

test('link: the adapter reset waits while someone is playing', async () => {
  const r = rig({ busy: true, fixAt: 'adapterReset' });
  await r.step(8);
  assert.deepEqual(r.calls, ['linkCycle']);
  assert.ok(r.events('piano.link.deferred').length > 0);
  r.state.busy = false;
  await r.step(4);
  assert.deepEqual(r.calls, ['linkCycle', 'adapterReset']);
});

/** The tablet as the backend reads it: the doctor's last check and the sequencer, over HTTP. */
function tabletActivity(check) {
  const body = (path) => (path === '/doctor' ? { ok: true, fixing: null, check } : { seq: { playing: false } });
  return new PianoBridgeLinkActionsAdapter({
    bridgeUrl: 'http://tab:8780',
    headers: {},
    fetchImpl: async (url) => ({ ok: true, status: 200, json: async () => body(new URL(url).pathname) }),
    sleep: async () => {},
  });
}

test('link: on a one-way link in an empty room the adapter reset runs without the busy wait', async () => {
  // The doctor's check as the tablet reports it in an empty room: its own probe echo is left
  // out, so nothing reached the bridge since the last check.
  const tablet = tabletActivity({ verdict: 'ble-zombie', bytesInSinceLast: 0 });
  const r = rig({ fixAt: 'adapterReset', activity: () => tablet.activity(), policy: { maxBusyWaitMs: 10 * 60_000 } });
  await r.step(10);
  assert.deepEqual(r.calls, ['linkCycle', 'adapterReset']);
  assert.equal(r.events('piano.link.deferred').length, 0, 'nobody is playing: no busy deferral');
});

test('link: real keys since the doctor\'s last check still hold the adapter reset', async () => {
  const tablet = tabletActivity({ verdict: 'ble-zombie', bytesInSinceLast: 120 });
  const r = rig({ fixAt: 'adapterReset', activity: () => tablet.activity(), policy: { maxBusyWaitMs: 10 * 60_000 } });
  await r.step(10);
  assert.deepEqual(r.calls, ['linkCycle']);
  assert.ok(r.events('piano.link.deferred').length > 0);
});

test('link: a page that went out is followed by a "back" card on recovery', async () => {
  const r = rig();
  await r.step(20);
  assert.equal(r.pushes.length, 1);
  r.state.fixed = true;
  await r.step(1);
  assert.equal(r.pushes.length, 2);
  assert.match(r.pushes[1].title, /back/);
});

test('link: waits while the tablet doctor is running its own ladder', async () => {
  const r = rig({ doctorFixing: true, fixAt: 'linkCycle' });
  await r.step(6);
  assert.deepEqual(r.calls, []);
  r.state.doctorFixing = false;
  await r.step(4);
  assert.deepEqual(r.calls, ['linkCycle']);
});

test('link: waits while the tablet doctor is still checking (a piano booting or one failed probe)', async () => {
  const r = rig({ verdict: 'checking', fixAt: 'linkCycle' });
  await r.step(6);
  assert.deepEqual(r.calls, [], 'no Bluetooth link cycle on a piano the doctor has not judged yet');
  r.state.verdict = 'ble-zombie';
  await r.step(4);
  assert.deepEqual(r.calls, ['linkCycle']);
});

test('link + speaker: one ladder at a time; neither acts inside the other\'s check window', async () => {
  let t = 1_790_000_000_000;
  const calls = [];
  const svc = new PianoBridgeSupervisorService({
    probe: { readHealth: async () => ({ ...DEAD, speaker: false }) },
    relaunch: async () => ({ ok: true }),
    readPianoPower: async () => 'on',
    notify: async () => {},
    compose: composePianoBridgePush,
    scheduler: { every: () => () => {} },
    clock: { now: () => t },
    logger: { debug() {}, info() {}, warn() {}, error() {} },
    deviceId: 'yellow-room-tablet',
    intervalMs: INTERVAL,
    speaker: {
      actions: {
        a2dpReconnect: async () => { calls.push([t, 'speaker:a2dpReconnect']); return { ok: true }; },
        bluetoothCycle: async () => { calls.push([t, 'speaker:btCycle']); return { ok: true }; },
      },
      plugCycle: async () => { calls.push([t, 'speaker:plugCycle']); return { ok: true }; },
      holdScreen: async () => {},
      publish: null,
      compose: () => null,
      policy: {},
    },
    link: {
      actions: {
        linkCycle: async () => { calls.push([t, 'link:linkCycle']); return { ok: true }; },
        probeEcho: async () => ({ echoed: false, rttMs: null, error: null }),
        activity: async () => ({ busy: false, known: true, doctorFixing: false }),
      },
      adapter: { describe: () => ({ kind: 'jamcorder', canReset: true }), reset: async () => { calls.push([t, 'link:adapterReset']); return { ok: true }; } },
      plugCycle: async () => { calls.push([t, 'link:instrumentPower']); return { ok: true }; },
      holdScreen: async () => {},
    },
  });
  for (let i = 0; i < 60; i++) { await svc.tick(); t += INTERVAL; }
  const radioOrPlug = calls.filter(([, c]) => c !== 'speaker:a2dpReconnect');
  assert.ok(radioOrPlug.some(([, c]) => c.startsWith('link:')));
  assert.ok(radioOrPlug.some(([, c]) => c.startsWith('speaker:')));
  // After each radio/plug action, the other ladder waits at least that action's check window.
  for (let i = 1; i < radioOrPlug.length; i++) {
    const [prevT, prev] = radioOrPlug[i - 1];
    const [curT, cur] = radioOrPlug[i];
    if (prev.split(':')[0] !== cur.split(':')[0]) {
      assert.ok(curT - prevT >= 45_000, `${cur} ran ${curT - prevT} ms after ${prev}`);
    }
  }
});

const WRONG_TARGET = [{ key: 'midi.targetMac', value: '64:49:A5:8B:9B:75', default: '10:65:36:36:62:66' }];

test('link: a MIDI link pointed at the wrong device is put back before any rung', async () => {
  const r = rig({ drift: WRONG_TARGET, fixAt: 'configRestore' });
  await r.step(4);
  assert.deepEqual(r.calls, ['restore:midi.targetMac']);
  const restored = r.events('piano.link.config-restored');
  assert.equal(restored.length, 1);
  assert.deepEqual(restored[0].data.changes, [{ key: 'midi.targetMac', from: '64:49:A5:8B:9B:75', to: '10:65:36:36:62:66' }]);
  assert.equal(r.events('piano.link.recovered').length, 1);
  assert.equal(r.svc.linkState().state, 'ok');
});

test('link: after a give-up, a wrong target found later restarts the ladder at once and says it is back', async () => {
  const r = rig();
  await r.step(20);
  assert.equal(r.events('piano.link.gave-up').length, 1);
  assert.equal(r.pushes.length, 1);
  // Someone at the panel switched MIDI off; it comes back as soon as it is restored.
  r.state.drift = [{ key: 'midi.enabled', value: false, default: true }];
  r.state.fixedByConfig = true;
  await r.step(3);
  assert.equal(r.events('piano.link.config-restored')[0].data.gaveUp, true);
  assert.equal(r.events('piano.link.recovered').length, 1);
  assert.equal(r.pushes.length, 2);
  assert.equal(r.svc.linkState().state, 'ok');
});

test('link: a restored target that still does not echo goes on to rung 1', async () => {
  const r = rig({ drift: WRONG_TARGET, fixAt: 'linkCycle' });
  await r.step(8);
  assert.deepEqual(r.calls, ['restore:midi.targetMac', 'linkCycle']);
  assert.equal(r.events('piano.link.recovered')[0].data.rung, 1);
});

test('link: a silent piano goes straight to the power cycle and says why', async () => {
  const r = rig({ verdict: 'piano-silent', fixAt: 'instrumentPower' });
  await r.step(8);
  assert.deepEqual(r.calls, ['instrumentPower']);
  const attempt = r.events('piano.link.attempt')[0].data;
  assert.equal(attempt.action, 'instrumentPower');
  assert.equal(attempt.reason, 'piano-silent');
  assert.equal(r.events('piano.link.recovered').length, 1);
});

test('link: a silent piano is never given an adapter reset when the power cycle does not help', async () => {
  const r = rig({ verdict: 'piano-silent' });
  await r.step(60);
  assert.ok(r.calls.length > 0);
  assert.ok(r.calls.every((c) => c === 'instrumentPower'), r.calls.join(','));
});

const HUNG = { verdict: 'jamcorder-unreachable' };

test('link: the tablet adapter reads the doctor\'s verdict as a dead MIDI box, a live one, or not known', async () => {
  assert.equal((await tabletActivity({ ...HUNG, bytesInSinceLast: 0 }).activity()).adapterDown, true);
  assert.equal((await tabletActivity({ verdict: 'ble-down', bytesInSinceLast: 0 }).activity()).adapterDown, false);
  assert.equal((await tabletActivity(null).activity()).adapterDown, null);
});

test('link: a hung MIDI box: no reset, no piano power cycle, and one card that names the box', async () => {
  const r = rig(HUNG);
  await r.step(120);
  assert.deepEqual(r.calls, ['linkCycle']);
  assert.equal(r.pushes.length, 1);
  assert.match(r.pushes[0].message, /Unplug the MIDI box’s power, wait 10 seconds/);
  assert.doesNotMatch(r.pushes[0].message, /Keys still reach/);
});

test('link: a hung MIDI box with its own plug is restarted without a person', async () => {
  const r = rig({ ...HUNG, adapterPlug: true, fixAt: 'adapterPower' });
  await r.step(20);
  assert.deepEqual(r.calls, ['linkCycle', 'adapterPower']);
  assert.equal(r.pushes.length, 0);
  assert.equal(r.svc.linkState().state, 'ok');
});

test('link: a rung is ok only when the piano answers after it', async () => {
  const r = rig({ fixAt: 'adapterReset' });
  await r.step(10);
  assert.deepEqual(r.events('piano.link.attempt-result').map((l) => [l.data.action, l.data.ok, l.data.accepted]),
    [['linkCycle', false, true], ['adapterReset', true, true]]);
});

test('link: a restarted server does not repeat a card already sent for this outage', async () => {
  const sent = { _msg: 'piano-bridge.supervisor.alert-sent', _time: '2027-01-01T05:00:00Z' };
  const well = { _msg: 'piano.link.recovered', _time: '2027-01-01T06:00:00Z' };
  const told = rig({ ...HUNG, queryLogs: async () => [sent] });
  await told.step(20);
  assert.equal(told.pushes.length, 0);
  told.state.fixed = true;
  await told.step(1);
  assert.match(told.pushes[0].title, /back/, 'the person told before the restart still hears it is back');
  const fresh = rig({ ...HUNG, queryLogs: async () => [well, sent] });
  await fresh.step(20);
  assert.equal(fresh.pushes.length, 1, 'well since then: a new outage');
  const broken = rig({ ...HUNG, queryLogs: async () => { throw new Error('down'); } });
  await broken.step(20);
  assert.equal(broken.pushes.length, 1);
});

test('link: a frozen tablet: nothing is cycled and the card says to restart the tablet', async () => {
  const r = rig({ verdict: 'tablet-stuck' });
  await r.step(60);
  assert.deepEqual(r.calls, []);
  assert.equal(r.pushes.length, 1);
  assert.match(r.pushes[0].message, /power button and choose Restart/);
});
