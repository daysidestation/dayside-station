// @vitest-environment node
// __backend/src/3_applications/devices/services/PianoMidiWakeService.test.mjs
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { PianoMidiWakeService } from "./PianoMidiWakeService.mjs";
import { ScreenOverrideService } from "../../../../../../__backend/src/3_applications/devices/services/ScreenOverrideService.mjs";
import { PianoMidiBridgeAdapter } from "../../adapters/bridge/PianoMidiBridgeAdapter.mjs";

class FakeWs { on() {} close() {} }

function makeService(overrides = {}) {
  const screenCalls = [];
  const setScreen = (on) => { screenCalls.push(on); return Promise.resolve({ ok: true }); };
  const deviceService = { get: () => ({ setScreen }) };
  let t = 1_000_000;
  const clock = { now: () => t };
  const advance = (ms) => { t += ms; };
  const fetchCalls = [];
  const fetchImpl = (url, opts = {}) => {
    fetchCalls.push([url, opts]);
    return Promise.resolve({ ok: true, json: () => Promise.resolve({ ok: true }) });
  };
  const screenOverride = new ScreenOverrideService({ clock });
  const bridge = new PianoMidiBridgeAdapter({
    bridgeUrl: 'ws://10.20.30.245:8780/',
    fetchImpl,
    now: () => clock.now(),
    WebSocketImpl: FakeWs,
    logger: { info() {}, warn() {} },
  });
  const svc = new PianoMidiWakeService({
    deviceService,
    deviceId: 'yellow-room-tablet',
    bridge,
    cooldownMs: 8000,
    clock,
    screenOverride,
    logger: { info() {}, warn() {} },
    ...overrides,
  });
  return { svc, screenCalls, advance, fetchCalls, screenOverride };
}

test('suppressWakeUntil skips screen wake pokes while suppressed, resumes after the deadline', async () => {
  const { svc, screenCalls, advance } = makeService();
  svc.suppressWakeUntil(1_000_000 + 30 * 60_000);

  // A note during suppression must NOT wake the screen.
  svc._handleNoteOnForTest();
  await Promise.resolve();
  assert.equal(screenCalls.length, 0);

  // After the deadline, a note wakes normally.
  advance(30 * 60_000 + 1);
  svc._handleNoteOnForTest();
  await Promise.resolve();
  assert.deepEqual(screenCalls, [true]);
});

test('suppressWakeUntil relays the deadline to the device as power.wakeSuppressUntilSec', async () => {
  const { svc, fetchCalls } = makeService();
  const deadline = 1_000_000 + 30 * 60_000;
  svc.suppressWakeUntil(deadline);
  await svc._relayDone();
  assert.equal(fetchCalls.length, 1);
  const [url, opts] = fetchCalls[0];
  assert.equal(url, 'http://10.20.30.245:8780/settings');
  assert.deepEqual(JSON.parse(opts.body), { key: 'power.wakeSuppressUntilSec', value: Math.ceil(deadline / 1000) });
});

test('resumeWake clears the off override and relays a cleared deadline to the device', async () => {
  const { svc, screenCalls, screenOverride, fetchCalls } = makeService();
  svc.suppressWakeUntil(1_000_000 + 30 * 60_000);
  await svc._relayDone();
  svc.resumeWake();
  await svc._relayDone();

  assert.equal(screenOverride.get('yellow-room-tablet'), null);
  assert.deepEqual(JSON.parse(fetchCalls.at(-1)[1].body), { key: 'power.wakeSuppressUntilSec', value: 0 });
  svc._handleNoteOnForTest();
  await Promise.resolve();
  assert.deepEqual(screenCalls, [true]);
});

// ── a kiosk window that is gone: escalate instead of waking a dark screen forever ──

const MISSING = { ready: false, kioskWindow: 'missing', screenOn: false };
const READY = { ready: true, kioskWindow: 'present', screenOn: true };
const UNKNOWN = { ready: false, kioskWindow: 'unknown' };

/** A tablet whose kiosk status is scripted, one answer per read (the last repeats). */
function makeKioskService(statuses) {
  const calls = [];
  const logs = [];
  let i = 0;
  const device = {
    setScreen: (on) => { calls.push(`screen ${on}`); return Promise.resolve({ ok: true }); },
    getStatus: () => {
      calls.push('status');
      const s = statuses[Math.min(i++, statuses.length - 1)];
      return s instanceof Error ? Promise.reject(s) : Promise.resolve(s);
    },
    foregroundKiosk: () => { calls.push('foreground'); return Promise.resolve({ ok: true, attached: true, relaunched: true }); },
  };
  const logger = {
    info: (event, data) => logs.push(['info', event, data]),
    warn: (event, data) => logs.push(['warn', event, data]),
  };
  const made = makeService({ deviceService: { get: () => device }, logger });
  const note = async () => { made.svc._handleNoteOnForTest(); await made.svc._wakeDone(); };
  const events = (name) => logs.filter(([, e]) => e === name);
  return { ...made, calls, logs, note, events };
}

test('a kiosk window missing on two wakes in a row is reported once and brought back once', async () => {
  const k = makeKioskService([MISSING, MISSING]);
  await k.note();
  assert.equal(k.events('piano-midi-wake.kiosk-missing').length, 0, 'one read is not enough: a window can be mid-restart');
  k.advance(9_000);
  await k.note();
  assert.equal(k.events('piano-midi-wake.kiosk-missing').length, 1);
  assert.equal(k.events('piano-midi-wake.kiosk-missing')[0][0], 'warn');
  assert.equal(k.calls.filter((c) => c === 'foreground').length, 1);
});

test('while the window is missing the screen is not poked again for 60 s', async () => {
  const k = makeKioskService([MISSING]);
  await k.note();
  k.advance(9_000);
  await k.note();
  const pokes = () => k.calls.filter((c) => c === 'screen true').length;
  assert.equal(pokes(), 2);
  for (let t = 0; t < 5; t++) { k.advance(9_000); await k.note(); }
  assert.equal(pokes(), 2, 'no pokes inside the hold');
  assert.equal(k.events('piano-midi-wake.kiosk-missing').length, 1, 'said once per episode');
  k.advance(20_000);   // past 60 s since the escalation
  await k.note();
  assert.equal(k.calls.filter((c) => c === 'foreground').length, 2, 'still missing after the hold: asked again');
  assert.equal(k.events('piano-midi-wake.kiosk-missing').length, 1, 'still the same episode');
});

test('a window that comes back is reported recovered, and normal wakes resume', async () => {
  const k = makeKioskService([MISSING, MISSING, READY]);
  await k.note();
  k.advance(9_000);
  await k.note();
  k.advance(9_000);
  await k.note();      // inside the hold: the read says ready
  assert.equal(k.events('piano-midi-wake.kiosk-recovered').length, 1);
  const before = k.calls.filter((c) => c === 'screen true').length;
  k.advance(9_000);
  await k.note();
  assert.equal(k.calls.filter((c) => c === 'screen true').length, before + 1, 'wakes again as normal');
  assert.equal(k.calls.filter((c) => c === 'foreground').length, 1);
});

test('a status read that fails is unknown, never missing', async () => {
  const k = makeKioskService([new Error('timeout'), { ready: false, provider: 'daylight-android', error: 'connect ECONNREFUSED' }, new Error('timeout')]);
  for (let t = 0; t < 3; t++) { await k.note(); k.advance(9_000); }
  assert.equal(k.events('piano-midi-wake.kiosk-missing').length, 0);
  assert.equal(k.calls.filter((c) => c === 'foreground').length, 0);
  assert.equal(k.calls.filter((c) => c === 'screen true').length, 3);
});

test('missing, unknown, missing is not two in a row', async () => {
  const k = makeKioskService([MISSING, UNKNOWN, MISSING, UNKNOWN]);
  for (let t = 0; t < 4; t++) { await k.note(); k.advance(9_000); }
  assert.equal(k.events('piano-midi-wake.kiosk-missing').length, 0);
  assert.equal(k.calls.filter((c) => c === 'foreground').length, 0);
});

test('only the adapter\'s kioskWindow flag is read, never the device\'s words', async () => {
  const k = makeKioskService([{ ready: false, reason: 'no kiosk activity' }]);
  for (let t = 0; t < 3; t++) { await k.note(); k.advance(9_000); }
  assert.equal(k.events('piano-midi-wake.kiosk-missing').length, 0);
});

test('a page that is not ready for another reason is not a missing window', async () => {
  const k = makeKioskService([{ ready: false, kioskWindow: 'present' }]);
  for (let t = 0; t < 3; t++) { await k.note(); k.advance(9_000); }
  assert.equal(k.events('piano-midi-wake.kiosk-missing').length, 0);
});
