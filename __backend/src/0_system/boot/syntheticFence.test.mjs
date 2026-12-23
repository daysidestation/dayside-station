import { chmodSync, cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { openSyntheticFence, writeSyntheticMarker } from './syntheticFence.mjs';

const key = 'h1_' + 'a'.repeat(43);
const capture = { list: () => [], record() {} };
let root, dataDir, env;

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'fence-')));
  dataDir = join(root, 'data');
  mkdirSync(dataDir);
  const keyFile = join(root, 'key');
  writeFileSync(keyFile, key + '\n', { mode: 0o600 });
  writeSyntheticMarker(dataDir, { installationId: 'fence-test', key });
  env = { DAYSIDE_ENV: 'test', DAYSIDE_HARNESS_URL: 'http://127.0.0.1:24999', DAYSIDE_HARNESS_KEY_FILE: keyFile };
});
afterEach(() => rmSync(root, { recursive: true, force: true }));
const open = (change = {}, options = {}) => openSyntheticFence({ env: { ...env, ...change }, dataDir, capture, ...options });

it('opens for a marked test installation', () => {
  expect(open()).toMatchObject({ installationId: 'fence-test', dataRoot: dataDir, host: '127.0.0.1', port: 24999 });
});

it('stays shut, without complaint, when no harness is configured', () => {
  expect(openSyntheticFence({ env: { DAYSIDE_ENV: 'production' }, dataDir, capture })).toBeNull();
});

it.each(['production', 'Test', 'dev', '', undefined])('refuses to start with harness settings when DAYSIDE_ENV is %s', value => {
  expect(() => open({ DAYSIDE_ENV: value })).toThrow('not marked as a test environment');
});

it('refuses a folder with no marker, and one with a marker copied from another folder', () => {
  const plain = join(root, 'plain');
  mkdirSync(plain);
  expect(() => open({}, { dataDir: plain })).toThrow('no valid synthetic marker');
  const copy = join(root, 'copy');
  cpSync(dataDir, copy, { recursive: true });
  expect(() => open({}, { dataDir: copy })).toThrow('no valid synthetic marker');
});

it('refuses a run key from another installation, a readable one and one inside the data', () => {
  const other = join(root, 'other');
  writeFileSync(other, 'h1_' + 'b'.repeat(43), { mode: 0o600 });
  expect(() => open({ DAYSIDE_HARNESS_KEY_FILE: other })).toThrow('belongs to another installation');
  const shared = join(root, 'shared');
  writeFileSync(shared, key);
  chmodSync(shared, 0o644);
  expect(() => open({ DAYSIDE_HARNESS_KEY_FILE: shared })).toThrow('missing or not private');
  const inside = join(dataDir, 'key');
  writeFileSync(inside, key, { mode: 0o600 });
  expect(() => open({ DAYSIDE_HARNESS_KEY_FILE: inside })).toThrow('missing or not private');
  expect(() => open({ DAYSIDE_HARNESS_KEY_FILE: undefined })).toThrow('missing or not private');
});

it('refuses an address beyond this machine, and a process whose outbound calls are not captured', () => {
  expect(() => open({ DAYSIDE_HARNESS_URL: 'http://0.0.0.0:24999' })).toThrow('not a loopback address');
  expect(() => open({}, { capture: null })).toThrow('outbound capture is not active');
});
