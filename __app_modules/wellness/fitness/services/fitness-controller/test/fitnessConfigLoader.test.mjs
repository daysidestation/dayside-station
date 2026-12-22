import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFitnessConfigLoader } from '../src/fitnessConfigLoader.mjs';

// 2026-12-18: the server answered 502 (an HTML page) while the bridge
// restarted; the bridge read no config, fell back to the local file (jump
// rope only) and never asked again, so the ball went unwatched for 10 hours.

const json = (body) => ({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => body });
const html502 = () => ({ ok: false, status: 502, headers: { get: () => 'text/html' }, json: async () => { throw new SyntaxError('Unexpected token < in JSON at position 0'); } });

function fakeTimers() {
  const pending = [];
  return {
    pending,
    setTimeout: (fn, ms) => { const t = { fn, ms }; pending.push(t); return t; },
    clearTimeout: (t) => { const i = pending.indexOf(t); if (i >= 0) pending.splice(i, 1); },
    async fire() { const t = pending.shift(); await t.fn(); return t.ms; },
  };
}

test('a good answer is the config, first time', async () => {
  const timers = fakeTimers();
  const loader = createFitnessConfigLoader({ url: 'http://x/api/v1/fitness', fetchImpl: async () => json({ equipment: [1] }), timers, log: () => {} });
  assert.deepEqual(await loader.loadOnce(), { equipment: [1] });
  assert.equal(timers.pending.length, 0);
});

test('a 502 page is a failure, never a config; the loader keeps asking (backing off to 60 s) until it gets one, then hands it over once', async () => {
  const timers = fakeTimers();
  const answers = [html502(), html502(), html502(), html502(), html502(), json({ equipment: ['ball'] })];
  const loaded = [];
  const logs = [];
  const loader = createFitnessConfigLoader({ url: 'http://x', fetchImpl: async () => answers.shift(), timers, log: (...a) => logs.push(a) });
  assert.equal(await loader.loadOnce(), null);
  loader.retryUntilLoaded((config) => loaded.push(config));
  const delays = [];
  while (timers.pending.length) delays.push(await timers.fire());
  assert.deepEqual(delays, [5000, 10000, 20000, 40000, 60000]);
  assert.deepEqual(loaded, [{ equipment: ['ball'] }]);
  assert.ok(logs.some(([level, msg]) => level === 'warn' && /502/.test(msg)));
});

test('stop cancels a pending retry', async () => {
  const timers = fakeTimers();
  const loader = createFitnessConfigLoader({ url: 'http://x', fetchImpl: async () => html502(), timers, log: () => {} });
  loader.retryUntilLoaded(() => assert.fail('never loaded'));
  assert.equal(timers.pending.length, 1);
  loader.stop();
  assert.equal(timers.pending.length, 0);
});

test('the loader says it is pending while it retries, and not after', async () => {
  const timers = fakeTimers();
  const answers = [html502(), json({ equipment: [] })];
  const loader = createFitnessConfigLoader({ url: 'http://x', fetchImpl: async () => answers.shift(), timers, log: () => {} });
  assert.equal(loader.isPending(), false);
  loader.retryUntilLoaded(() => {});
  assert.equal(loader.isPending(), true);
  while (timers.pending.length) await timers.fire();
  assert.equal(loader.isPending(), false);
});

test('stop ends the pending state', () => {
  const timers = fakeTimers();
  const loader = createFitnessConfigLoader({ url: 'http://x', fetchImpl: async () => html502(), timers, log: () => {} });
  loader.retryUntilLoaded(() => {});
  loader.stop();
  assert.equal(loader.isPending(), false);
});
