import { afterEach, beforeEach, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileStore } from '../services/relay/container/fileStore.mjs';

let dir;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'relay-store-')); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it('retains existing installation fields across updates and clears transient connections on restart', async () => {
  const key = 'installation:example';
  writeFileSync(join(dir, 'relay.json'), JSON.stringify({ [key]: { epoch: 1, extension: true, connection: 'gone' } }));
  const store = fileStore(dir);
  expect(await store.get(key)).toEqual({ epoch: 1, extension: true, connection: null });
  await store.put('connection:live', { name: 'example' });
  const update = value => ({ ...value, epoch: value.epoch + 1, connection: 'live' });
  const results = await Promise.all([store.update(key, update), store.update(key, update)]);
  expect(results.map(row => row.epoch)).toEqual([2, 3]);
  expect(await store.get(key)).toMatchObject({ connection: 'live' });
  const restarted = fileStore(dir);
  expect(await restarted.get(key)).toEqual({ epoch: 3, extension: true, connection: null });
  expect(await restarted.get('connection:live')).toBeNull();
});

it('keeps failed relay mutations invisible and the previous bytes intact', async () => {
  const file = join(dir, 'relay.json');
  const store = fileStore(dir);
  const previous = { expiresAt: 42 };
  await store.put('pairing', previous);
  const bytes = readFileSync(file);
  const blocked = join(dir, 'relay.json.new');
  mkdirSync(blocked);
  for (const change of [
    () => store.put('pairing', { expiresAt: 43 }),
    () => store.update('pairing', row => ({ ...row, expiresAt: 44 })),
    () => store.delete('pairing'),
  ]) {
    const failed = change();
    const visible = store.get('pairing');
    await expect(failed).rejects.toThrow();
    expect(await visible).toEqual(previous);
    expect(await store.get('pairing')).toEqual(previous);
    expect(readFileSync(file)).toEqual(bytes);
    expect(await fileStore(dir).get('pairing')).toEqual(previous);
  }
  rmdirSync(blocked);
  await store.delete('pairing');
  expect(await fileStore(dir).get('pairing')).toBeNull();
});

it('refuses unreadable or non-mapping relay state without initializing over it', () => {
  const file = join(dir, 'relay.json');
  for (const raw of ['{', '[]', 'true', '"other"', 'null']) {
    writeFileSync(file, raw);
    expect(() => fileStore(dir)).toThrow();
    expect(readFileSync(file, 'utf8')).toBe(raw);
  }
});
