// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { YamlGratitudeDatastore } from './YamlGratitudeDatastore.mjs';

describe('gratitude snapshot restore', () => {
  let dir; let files; let store;
  const board = (text) => ({ selections: { gratitude: [{ id: text, item: { id: 'one', text } }], hopes: [] } });

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gratitude-restore-'));
    files = new Map();
    store = new YamlGratitudeDatastore({
      logger: { info() {} },
      dataService: { household: {
        read: (rel) => files.get(rel) ?? null,
        readStrictEntry: (rel) => ({ found: files.has(rel), value: structuredClone(files.get(rel)) }),
        write: (rel, data) => { files.set(rel, data); return true; },
        resolvePath: (rel) => path.join(dir, `${rel}.yml`),
      } },
    });
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('finds only the snapshot that was named', async () => {
    await store.saveSnapshot('h', { id: 'abc-123', ...board('old') });
    await expect(store.loadSnapshot('h', 'abc')).resolves.toBeNull();
    await expect(store.loadSnapshot('h', 'nothing')).resolves.toBeNull();
    await expect(store.loadSnapshot('h', 'abc-123')).resolves.toMatchObject({ id: 'abc-123' });
    const [{ name }] = await store.listSnapshots('h');
    await expect(store.loadSnapshot('h', name)).resolves.toMatchObject({ id: 'abc-123' });
  });

  it('keeps the board it replaces, without making that the latest', async () => {
    await store.saveSnapshot('h', { id: 'saved', ...board('old') });
    files.set('gratitude/selections.gratitude.yml', board('current').selections.gratitude);
    await store.restoreSnapshot('h', await store.loadSnapshot('h'));

    const copy = (await store.listSnapshots('h')).find((entry) => entry.id.startsWith('before-restore'));
    await expect(store.loadSnapshot('h', copy.id)).resolves.toMatchObject({ selections: { gratitude: [{ id: 'current' }] } });
    await expect(store.loadSnapshot('h')).resolves.toMatchObject({ id: 'saved' });
  });
});
