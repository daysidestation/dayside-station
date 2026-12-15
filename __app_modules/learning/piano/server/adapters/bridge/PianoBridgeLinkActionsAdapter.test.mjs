// @vitest-environment node
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { PianoBridgeLinkActionsAdapter } from './PianoBridgeLinkActionsAdapter.mjs';

function fake(routes) {
  const calls = [];
  const fetchImpl = async (url, opts = {}) => {
    const path = new URL(url).pathname;
    const key = `${opts.method ?? 'GET'} ${path}`;
    calls.push({ key, body: opts.body ? JSON.parse(opts.body) : undefined, headers: opts.headers });
    const r = routes[key];
    if (!r) return { ok: false, status: 404, json: async () => ({}) };
    const v = typeof r === 'function' ? r(calls.at(-1)) : r;
    if (v instanceof Error) throw v;
    return { ok: (v.status ?? 200) === 200, status: v.status ?? 200, json: async () => v.body ?? {} };
  };
  const slept = [];
  const a = new PianoBridgeLinkActionsAdapter({
    bridgeUrl: 'http://tab:8780', headers: { 'x-dayside-token': 'tok' }, fetchImpl, sleep: async (ms) => { slept.push(ms); },
  });
  return { a, calls, slept };
}

test('link cycle: radio off, settle, radio on, settle, MIDI connect, all with the token', async () => {
  const { a, calls, slept } = fake({
    'POST /bluetooth/power': { body: { ok: true, accepted: true } },
    'POST /connect': { body: { ok: true } },
  });
  assert.deepEqual(await a.linkCycle(4000), { ok: true, error: null });
  assert.deepEqual(calls.map((c) => c.key), ['POST /bluetooth/power', 'POST /bluetooth/power', 'POST /connect']);
  assert.deepEqual(calls.map((c) => c.body?.enabled), [false, true, undefined]);
  assert.equal(calls[0].headers['x-dayside-token'], 'tok');
  assert.deepEqual(slept, [4000, 8000]);
});

test('link cycle: once the radio is off, turning it on is retried', async () => {
  let ons = 0;
  const { a, calls } = fake({
    'POST /bluetooth/power': (c) => (c.body.enabled ? (++ons === 1 ? { status: 500 } : { body: { ok: true } }) : { body: { ok: true } }),
    'POST /connect': { body: { ok: true } },
  });
  assert.equal((await a.linkCycle(0)).ok, true);
  assert.equal(calls.filter((c) => c.body?.enabled === true).length, 2);
});

test('link cycle: a refused radio-off stops before touching anything else', async () => {
  const { a, calls } = fake({ 'POST /bluetooth/power': { body: { ok: false, error: 'Unknown Bluetooth action' } } });
  const r = await a.linkCycle(0);
  assert.equal(r.ok, false);
  assert.match(r.error, /radio off: Unknown Bluetooth action/);
  assert.equal(calls.length, 1);
});

test('probe echo: reads echoed and rtt; a failure is unknown', async () => {
  assert.deepEqual(await fake({ 'POST /loopback': { body: { ok: true, echoed: true, rttMs: 35 } } }).a.probeEcho(),
    { echoed: true, rttMs: 35, error: null });
  assert.equal((await fake({ 'POST /loopback': { body: { ok: true, sent: false, echoed: false } } }).a.probeEcho()).echoed, false);
  assert.equal((await fake({}).a.probeEcho()).echoed, null);
});

test('activity: keys since the last doctor check or a playing take is busy; unreadable is busy', async () => {
  const at = (bytes, playing) => fake({
    'GET /doctor': { body: { ok: true, check: { bytesInSinceLast: bytes } } },
    'GET /status': { body: { seq: { playing } } },
  }).a.activity();
  assert.deepEqual(await at(0, false), { busy: false, known: true, doctorFixing: false, verdict: null, playing: false });
  assert.deepEqual(await at(120, false), { busy: true, known: true, doctorFixing: false, verdict: null, playing: false });
  assert.deepEqual(await at(0, true), { busy: true, known: true, doctorFixing: false, verdict: null, playing: true });
  assert.deepEqual(await fake({}).a.activity(), { busy: true, known: false, doctorFixing: false, verdict: null, playing: null });
  const noSeq = await fake({
    'GET /doctor': { body: { ok: true, check: { bytesInSinceLast: 0 } } },
    'GET /status': { body: {} },
  }).a.activity();
  assert.equal(noSeq.playing, null, 'no sequencer block is unknown, not "not playing"');
  assert.equal(noSeq.busy, true);
  const fixing = await fake({
    'GET /doctor': { body: { ok: true, fixing: 'L2', check: { bytesInSinceLast: 0 } } },
    'GET /status': { body: {} },
  }).a.activity();
  assert.equal(fixing.doctorFixing, true);
  const silent = await fake({
    'GET /doctor': { body: { ok: true, check: { verdict: 'piano-silent', bytesInSinceLast: 0 } } },
    'GET /status': { body: {} },
  }).a.activity();
  assert.equal(silent.verdict, 'piano-silent');
});

const SETTINGS = { body: { settings: [
  { key: 'midi.targetMac', value: '64:49:a5:8b:9b:75', default: '10:65:36:36:62:66', overridden: true },
  { key: 'midi.targetName', value: 'jam-7e6', default: 'jam-7e6', overridden: true },
  { key: 'midi.enabled', value: false, default: true, overridden: true },
  { key: 'midi.blocklistMacs', value: 'E4:17:D8:55:0B:7E', default: '10:2E:AB:D9:1F:99', overridden: true },
  { key: 'speaker.mac', value: '11:22:33:44:55:66', default: '64:49:A5:8B:9B:75', overridden: true },
] } };

test('link config: reports only the MIDI target and switch that left the device file', async () => {
  const { a } = fake({ 'GET /settings': SETTINGS });
  const r = await a.linkConfig();
  assert.equal(r.known, true);
  assert.deepEqual(r.drift, [
    { key: 'midi.targetMac', value: '64:49:a5:8b:9b:75', default: '10:65:36:36:62:66' },
    { key: 'midi.enabled', value: false, default: true },
  ]);
});

test('link config: a MAC differing only in case, an empty default or no override is not drift', async () => {
  const { a } = fake({ 'GET /settings': { body: { settings: [
    { key: 'midi.targetMac', value: '10:65:36:36:62:66', default: '10:65:36:36:62:66'.toLowerCase(), overridden: true },
    { key: 'midi.targetName', value: 'x', default: '', overridden: true },
    { key: 'midi.enabled', value: false, default: true, overridden: false },
  ] } } });
  assert.deepEqual((await a.linkConfig()).drift, []);
});

test('link config: an unreadable /settings is unknown, never drift', async () => {
  const { a } = fake({ 'GET /settings': { status: 500 } });
  assert.deepEqual(await a.linkConfig(), { known: false, drift: [] });
});

test('link config: restoring writes each default, then reconnects MIDI', async () => {
  const { a, calls } = fake({ 'POST /settings': { body: { ok: true } }, 'POST /connect': { body: { ok: true } } });
  const r = await a.restoreLinkConfig([
    { key: 'midi.targetMac', value: 'x', default: '10:65:36:36:62:66' },
    { key: 'midi.enabled', value: false, default: true },
  ]);
  assert.deepEqual(r, { ok: true, error: null });
  assert.deepEqual(calls.map((c) => [c.key, c.body]), [
    ['POST /settings', { key: 'midi.targetMac', value: '10:65:36:36:62:66' }],
    ['POST /settings', { key: 'midi.enabled', value: true }],
    ['POST /connect', undefined],
  ]);
});

test('link cycle under a lease: lease= on the radio and connect calls', async () => {
  const urls = [];
  const fetchImpl = async (url) => { urls.push(url); return { ok: true, status: 200, json: async () => ({ ok: true }) }; };
  const a = new PianoBridgeLinkActionsAdapter({ bridgeUrl: 'http://tab:8780', fetchImpl, sleep: async () => {} });
  assert.equal((await a.linkCycle(0, { lease: 'backend-link' })).ok, true);
  assert.deepEqual(urls, [
    'http://tab:8780/bluetooth/power?lease=backend-link',
    'http://tab:8780/bluetooth/power?lease=backend-link',
    'http://tab:8780/connect?lease=backend-link',
  ]);
});

test('link cycle: 409 busy stops the cycle and reports the holder; a radio already off is not retried', async () => {
  const held = { owner: 'doctor-person' };
  let power = 0;
  const { a, calls } = fake({
    'POST /bluetooth/power': () => (++power === 1 ? { body: { ok: true } } : { status: 409, body: { ok: false, code: 'busy', lease: held } }),
    'POST /connect': { body: { ok: true } },
  });
  const r = await a.linkCycle(0, { lease: 'backend-link' });
  assert.equal(r.ok, false);
  assert.equal(r.busy, true);
  assert.deepEqual(r.lease, held);
  assert.deepEqual(calls.map((c) => c.key), ['POST /bluetooth/power', 'POST /bluetooth/power']);
});
