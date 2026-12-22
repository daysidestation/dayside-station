import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { trust } from './trust.mjs';
import { buildRequest, resolveDevice } from './dayside-device.mjs';

test('rotation persists proofs before staging and waits for acknowledgement', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'trust-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const file = join(dir, 'pair');
  const hashes = await trust(['generate', 'test', file]);
  const pair = JSON.parse(readFileSync(file));
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.ok(!hashes.includes(pair.controlToken) && !hashes.includes(pair.recoveryToken));
  await assert.rejects(trust(['generate', 'test', file]));
  const calls = [];
  const invoke = (action, port = '18781') => trust([action, 'test', file, port], {
    active: async () => ({ recoveryToken: 'old' }),
    request: async (url, options) => {
      calls.push({ url, ...options });
      return { status: url.endsWith('revoke') ? 401 : 200 };
    },
  });
  await assert.rejects(invoke('commit', '123@remote'));
  await invoke('stage');
  await invoke('commit');
  await assert.rejects(invoke('revoke'));
  assert.equal(calls[0].headers['X-Dayside-Token'], 'old');
  assert.ok(hashes.includes(calls[0].headers['X-Dayside-Control-Hash']));
  assert.equal(calls[1].headers['X-Dayside-Token'], pair.recoveryToken);
  assert.equal(calls[1].headers['X-Dayside-Control'], pair.controlToken);
  assert.equal(calls[1].url, 'http://127.0.0.1:18781/trust/commit');
  assert.equal(calls[1].redirect, 'error');
});

test('split credentials never fall back to legacy authority', () => {
  const entry = { host: 'localhost', token: 'legacy', controlToken: 'c' };
  assert.throws(() => resolveDevice({ test: entry }, 'test'));
  const device = resolveDevice({ test: { ...entry, recoveryToken: 'r' } }, 'test');
  const header = (method, path, plane) => buildRequest(device, { port: 1, lifelinePort: 2 }, { method, path, plane }).headers['X-Dayside-Token'];
  assert.equal(header('GET', '/payload'), 'c');
  assert.equal(header('POST', '/payload'), 'r');
  assert.equal(header('GET', '/debug/log'), 'r');
  assert.equal(header('GET', '/status', 'lifeline'), 'r');
});
