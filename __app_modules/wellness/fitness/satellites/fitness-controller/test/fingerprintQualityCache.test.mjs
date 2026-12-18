import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createQualityCache, templateStoreSignature } from "../src/fingerprintQualityCache.mjs";

test('reuses the last result while the store is unchanged', async () => {
  let sig = 'a';
  let runs = 0;
  const cache = createQualityCache({ signature: async () => sig, compute: async () => ({ qualities: { n: ++runs } }) });
  assert.deepEqual(await cache.get(), { qualities: { n: 1 } });
  assert.deepEqual(await cache.get(), { qualities: { n: 1 } });
  sig = 'b';
  assert.deepEqual(await cache.get(), { qualities: { n: 2 } });
  assert.equal(runs, 2);
});

test('concurrent gets share one computation', async () => {
  let runs = 0;
  let release;
  const gate = new Promise((r) => { release = r; });
  const cache = createQualityCache({ signature: async () => 's', compute: async () => { runs += 1; await gate; return { qualities: {} }; } });
  const a = cache.get();
  const b = cache.get();
  release();
  await Promise.all([a, b]);
  assert.equal(runs, 1);
});

test('a failed computation is not cached', async () => {
  let runs = 0;
  const cache = createQualityCache({ signature: async () => 's', compute: async () => { runs += 1; if (runs === 1) throw new Error('boom'); return { qualities: {} }; } });
  await assert.rejects(cache.get());
  assert.deepEqual(await cache.get(), { qualities: {} });
  assert.equal(runs, 2);
});

test('signature changes when a template is added, removed or rewritten', async () => {
  const files = new Map([['a.tpl', { size: 10, mtimeMs: 1 }], ['notes.txt', { size: 1, mtimeMs: 1 }]]);
  const fs = { readdir: async () => [...files.keys()], stat: async (p) => files.get(p.split('/').pop()) };
  const s1 = await templateStoreSignature('/store', fs);
  files.set('b.tpl', { size: 12, mtimeMs: 2 });
  const s2 = await templateStoreSignature('/store', fs);
  files.delete('b.tpl');
  files.set('a.tpl', { size: 10, mtimeMs: 3 });
  const s3 = await templateStoreSignature('/store', fs);
  assert.notEqual(s1, s2);
  assert.notEqual(s1, s3);
  assert.equal(s1.includes('notes'), false);
});
