// @vitest-environment node
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { PianoBridgeLeaseAdapter } from './PianoBridgeLeaseAdapter.mjs';

function fake(routes) {
  const calls = [];
  const fetchImpl = async (url, opts = {}) => {
    const u = new URL(url);
    const key = `${opts.method ?? 'GET'} ${u.pathname}`;
    calls.push({ key, query: Object.fromEntries(u.searchParams), headers: opts.headers });
    const v = routes[key];
    if (!v) return { ok: false, status: 404, json: async () => ({}) };
    if (v instanceof Error) throw v;
    return { ok: (v.status ?? 200) === 200, status: v.status ?? 200, json: async () => v.body ?? {} };
  };
  return { a: new PianoBridgeLeaseAdapter({ bridgeUrl: 'ws://tab:8780', headers: { 'x-daylight-token': 'tok' }, fetchImpl }), calls };
}

test('take: owner, ttl and rung go in the query, with the token', async () => {
  const { a, calls } = fake({ 'POST /doctor/lease': { body: { ok: true, lease: { owner: 'backend-link' } } } });
  const r = await a.take('backend-link', 69_000, 'linkCycle');
  assert.deepEqual(r, { ok: true, lease: { owner: 'backend-link' }, ttlMs: 69_000 });
  assert.deepEqual(calls[0].query, { owner: 'backend-link', ttlMs: '69000', rung: 'linkCycle' });
  assert.equal(calls[0].headers['x-daylight-token'], 'tok');
});

test('take: the ttl is held to the tablet\'s 1 s to 10 min range', async () => {
  const { a, calls } = fake({ 'POST /doctor/lease': { body: { ok: true } } });
  await a.take('backend-link', 5, 'x');
  await a.take('backend-link', 9_999_999, 'x');
  assert.deepEqual(calls.map((c) => c.query.ttlMs), ['1000', '600000']);
});

test('take: 409 is busy with the holder, 404 is unsupported, a network error is an error', async () => {
  const held = { owner: 'doctor-person' };
  assert.deepEqual(await fake({ 'POST /doctor/lease': { status: 409, body: { ok: false, code: 'busy', lease: held } } }).a.take('backend-link', 1000, 'x'),
    { ok: false, busy: true, lease: held });
  assert.deepEqual(await fake({}).a.take('backend-link', 1000, 'x'), { ok: false, unsupported: true });
  const r = await fake({ 'POST /doctor/lease': new Error('ECONNREFUSED') }).a.take('backend-link', 1000, 'x');
  assert.equal(r.ok, false);
  assert.match(r.error, /ECONNREFUSED/);
});

test('release: reports whether the lease was still ours', async () => {
  assert.deepEqual(await fake({ 'POST /doctor/lease/release': { body: { ok: true, released: true } } }).a.release('backend-link'), { ok: true, released: true });
  assert.deepEqual(await fake({ 'POST /doctor/lease/release': { body: { ok: true, released: false } } }).a.release('backend-link'), { ok: true, released: false });
  assert.deepEqual(await fake({}).a.release('backend-link'), { ok: false, unsupported: true });
});

test('read: the lease from /doctor; no lease key means an older payload', async () => {
  const lease = { owner: 'doctor-auto' };
  assert.deepEqual(await fake({ 'GET /doctor': { body: { lease } } }).a.read(), { supported: true, lease });
  assert.deepEqual(await fake({ 'GET /doctor': { body: { lease: null } } }).a.read(), { supported: true, lease: null });
  assert.deepEqual(await fake({ 'GET /doctor': { body: { fixing: null } } }).a.read(), { supported: false, lease: null });
  assert.deepEqual(await fake({}).a.read(), { supported: null, lease: null });
});
