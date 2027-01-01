import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HouseholdYamlDocumentStore } from '#adapters/persistence/yaml/HouseholdYamlDocumentStore.mjs';
import { createTriggerApiRouter } from '../../../../__capabilities/device-dispatch/server/composition/triggerApi.mjs';
import { YamlObservedStateStore } from '#adapters/persistence/yaml/YamlObservedStateStore.mjs';

function fakeIO(initial = {}) {
  const disk = { 'triggers/nfc.observed': initial };
  return {
    loadFile: (p) => disk[p],
    saveFile: (p, data) => { disk[p] = data; },
    _disk: disk,
  };
}

describe('YamlObservedStateStore', () => {
  it('records first_seen + last_seen + count on first sight', async () => {
    const io = fakeIO();
    const store = new YamlObservedStateStore(io);
    store.load();
    const r = await store.record('aa', '2026-07-11 10:00:00');
    expect(r).toEqual({ first_seen: '2026-07-11 10:00:00', last_seen: '2026-07-11 10:00:00', count: 1 });
    expect(io._disk['triggers/nfc.observed'].aa.count).toBe(1);
  });

  it('preserves first_seen and bumps last_seen + count on re-sight', async () => {
    const io = fakeIO({ aa: { first_seen: '2026-07-01 09:00:00', last_seen: '2026-07-01 09:00:00', count: 3 } });
    const store = new YamlObservedStateStore(io);
    store.load();
    const r = await store.record('aa', '2026-07-11 10:00:00');
    expect(r.first_seen).toBe('2026-07-01 09:00:00');
    expect(r.last_seen).toBe('2026-07-11 10:00:00');
    expect(r.count).toBe(4);
  });

  it('has() reflects the loaded cache', () => {
    const store = new YamlObservedStateStore(fakeIO({ bb: { first_seen: 'x', last_seen: 'x', count: 1 } }));
    store.load();
    expect(store.has('bb')).toBe(true);
    expect(store.has('zz')).toBe(false);
  });

  it('load() falls back to empty map if loadFile throws', () => {
    const io = {
      loadFile: () => { throw new Error('YAML parse error'); },
      saveFile: () => {},
    };
    const store = new YamlObservedStateStore(io);
    const cache = store.load();
    expect(cache).toEqual({});
    expect(store.has('anything')).toBe(false);
  });
});

it('merges legacy tag spellings while preserving extra fields and first sighting', async () => {
  const io = fakeIO({
    '04_Aa': { first_seen: '2025', last_seen: '2026', count: 2, label: 'old' },
    '04aa': { first_seen: '2026', last_seen: '2027', count: 3, source: 'reader' },
  });
  const store = new YamlObservedStateStore(io);
  await store.record('04:aa', '2028');
  expect(io._disk['triggers/nfc.observed']).toEqual({
    '04aa': { first_seen: '2025', last_seen: '2028', count: 6, label: 'old', source: 'reader' },
  });
});

it('merges unquoted YAML sightings by time across tag spellings when another tag is scanned', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nfc-chronology-'));
  try {
    const documents = new HouseholdYamlDocumentStore({ householdDirectory: root });
    documents.save('triggers/sources', { desk: { modality: 'nfc', target: 'desk-tv', action: 'play' } });
    fs.writeFileSync(path.join(root, 'triggers/nfc.observed.yml'), `04_F0_00_00:
  first_seen: 2026-10-18T09:00:00Z
  last_seen: 2026-10-18T11:00:00Z
  count: 2
  label: old
04f00000:
  first_seen: 2026-10-19T09:00:00Z
  last_seen: 2026-10-19T11:00:00Z
  count: 3
  source: reader
`);
    const { tagRegistry } = createTriggerApiRouter({
      deviceServices: { deviceService: {} }, wakeAndLoadService: {}, broadcast() {}, logger: {},
      contentIdResolver: { resolve: id => ({ id }) }, loadFile: documents.load, saveFile: documents.save,
      loadForUpdate: documents.loadForUpdate,
    });
    await tagRegistry.recordObserved('bb', '2026-10-20 10:00:00');
    expect(documents.load('triggers/nfc.observed')).toEqual({
      '04f00000': {
        first_seen: new Date('2026-10-18T09:00:00Z'), last_seen: new Date('2026-10-19T11:00:00Z'),
        count: 5, label: 'old', source: 'reader',
      },
      bb: { first_seen: '2026-10-20 10:00:00', last_seen: '2026-10-20 10:00:00', count: 1 },
    });
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

it('refuses to record over unreadable tag history even when a display cache exists', async () => {
  const io = fakeIO({ aa: { first_seen: 'then', last_seen: 'then', count: 3 } });
  let denied = false;
  const store = new YamlObservedStateStore({
    ...io, loadFile: path => {
      if (denied) throw new Error('unreadable');
      return io.loadFile(path);
    },
  });
  store.load();
  denied = true;
  await expect(store.record('aa', 'now')).rejects.toThrow(/unreadable/);
  expect(io._disk['triggers/nfc.observed'].aa.count).toBe(3);
  denied = false;
  expect(await store.record('aa', 'later')).toMatchObject({ first_seen: 'then', count: 4 });
});

it('keeps a failed observation out of the cache and retries without doubling it', async () => {
  const io = fakeIO();
  let ok = false;
  const store = new YamlObservedStateStore({ ...io, saveFile: (...args) => ok ? io.saveFile(...args) : false });
  store.load();
  await expect(store.record('aa', 'first')).rejects.toThrow();
  expect(store.has('aa')).toBe(false);
  ok = true;
  expect(await store.record('aa', 'second')).toEqual({ first_seen: 'second', last_seen: 'second', count: 1 });
});

it('guards the observed file through the trigger router with real household YAML', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nfc-observed-'));
  try {
    const documents = new HouseholdYamlDocumentStore({ householdDirectory: root });
    documents.save('triggers/sources', { desk: { modality: 'nfc', target: 'desk-tv', action: 'play' } });
    const file = path.join(root, 'triggers/nfc.observed.yaml');
    fs.writeFileSync(file, 'null');
    const { tagRegistry } = createTriggerApiRouter({
      deviceServices: { deviceService: {} }, wakeAndLoadService: {}, broadcast() {}, logger: {},
      contentIdResolver: { resolve: id => ({ id }) }, loadFile: documents.load, saveFile: documents.save,
      loadForUpdate: documents.loadForUpdate,
    });
    for (const source of ['null', '', '[]', '[', 'aa: null', 'aa: { count: bad }']) {
      fs.writeFileSync(file, source);
      await expect(tagRegistry.recordObserved('aa', 'now')).rejects.toThrow();
      expect(fs.readFileSync(file, 'utf8')).toBe(source);
      expect(fs.existsSync(path.join(root, 'triggers/nfc.observed.yml'))).toBe(false);
    }
    fs.writeFileSync(file, 'aa: { first_seen: then, last_seen: then, count: 3 }');
    expect(await tagRegistry.recordObserved('aa', 'now')).toEqual({ created: false });
    expect(documents.load('triggers/nfc.observed.yaml').aa).toEqual({ first_seen: 'then', last_seen: 'now', count: 4 });
    expect(fs.existsSync(path.join(root, 'triggers/nfc.observed.yml'))).toBe(false);
    const duplicate = path.join(root, 'triggers/nfc.observed.yml');
    fs.writeFileSync(duplicate, '{}');
    await expect(tagRegistry.recordObserved('aa', 'later')).rejects.toThrow(/conflicting/i);
    expect(fs.readFileSync(duplicate, 'utf8')).toBe('{}');
    expect(documents.load('triggers/nfc.observed.yaml').aa.count).toBe(4);
    expect(documents.load('triggers/bindings/nfc')).toBeNull();
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
