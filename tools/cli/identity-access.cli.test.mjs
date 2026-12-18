// @vitest-environment node
import { once } from 'node:events';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { createOperatorRouter } from '#api/v1/routers/operator.mjs';
import { main } from './identity-access.cli.mjs';

it('passes versioned commands to an explicitly selected private operator listener and refuses external origins and shared key files', async () => {
  const root = mkdtempSync(join(tmpdir(), 'iam-operator-cli-'));
  const keyFile = join(root, 'operator.key');
  const key = 'synthetic-operator-key-for-cli';
  writeFileSync(keyFile, key + '\n', { mode: 0o600 });
  const authority = { runCutover: vi.fn(async (operation, input, proof) => {
    expect(proof).toBe(key);
    return { operation, ...input, ready: true };
  }) };
  const local = express().use(createOperatorRouter({ authority, extractProof: req => req.get('X-Dayside-Operator-Key') }));
  const listener = local.listen(0, '127.0.0.1');
  try {
    await once(listener, 'listening');
    const [output, errors] = [[], []];
    const env = { DAYSIDE_OPERATOR_URL: `http://127.0.0.1:${listener.address().port}`, DAYSIDE_OPERATOR_KEY_FILE: keyFile };
    const run = (args, extra = {}) => main(args, { env: { ...env, ...extra }, output: { write: line => output.push(line) }, errors: { write: line => errors.push(line) } });
    const selection = ['--household', 'a', '--surface', 'admin'];
    const preview = await run(['preview', ...selection]);
    expect(preview, errors.join('')).toBe(0);
    expect(JSON.parse(output.at(-1))).toMatchObject({ operation: 'preview', householdId: 'a', surfaceId: 'admin', ready: true });
    expect(await run(['activate', ...selection, '--revision', '3', '--source-digest', 'b'.repeat(64)])).toBe(0);
    expect(authority.runCutover).toHaveBeenLastCalledWith('activate', { householdId: 'a', surfaceId: 'admin', expectedRevision: 3, sourceDigest: 'b'.repeat(64) }, key);
    expect(await run(['rollback', ...selection, '--revision', '4'], { DAYSIDE_OPERATOR_URL: 'https://other.house.test' })).toBe(1);
    expect(await run(['preview', ...selection], { DAYSIDE_DATA_PATH: root })).toBe(1);
    chmodSync(keyFile, 0o644);
    expect(await run(['preview', ...selection])).toBe(1);
    expect(authority.runCutover).toHaveBeenCalledTimes(2);
    expect(errors.join('')).not.toContain(key);
  } finally {
    await new Promise(resolve => listener.close(resolve));
    rmSync(root, { recursive: true, force: true });
  }
});

it('refuses inventory for an empty operator data root', async ({ onTestFinished }) => {
  const root = mkdtempSync(join(tmpdir(), 'empty-inventory-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const createInventory = vi.fn();
  const status = await main(['inventory', '--since', '2026-11-26T00:00:00Z', '--until', '2026-12-03T00:00:00Z'], {
    env: { DAYSIDE_DATA_PATH: root, DAYSIDE_LOGSTORE: 'http://logs.example' }, createInventory,
    output: { write: vi.fn() }, errors: { write: vi.fn() },
  });
  expect(status).toBe(1);
  expect(createInventory).not.toHaveBeenCalled();
});
