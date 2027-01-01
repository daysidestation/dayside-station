import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { HouseholdYamlDocumentStore } from '#adapters/persistence/yaml/HouseholdYamlDocumentStore.mjs';
import { FilesystemYamlDirectoryCatalog } from '#adapters/persistence/files/FilesystemYamlDirectoryCatalog.mjs';
import { YamlTriggerConfigRepository } from '../../../../__capabilities/device-dispatch/server/adapters/YamlTriggerConfigRepository.mjs';
import { createTriggerApiRouter } from '../../../../__capabilities/device-dispatch/server/composition/triggerApi.mjs';

const base = 'triggers/bindings/nfc';
let root, files, reader;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'nfc-bindings-'));
  files = new HouseholdYamlDocumentStore({ householdDirectory: root });
  files.save('triggers/sources', { desk: { modality: 'nfc', target: 'desk-tv', action: 'play' } });
  const catalog = new FilesystemYamlDirectoryCatalog({ root });
  reader = { loadFile: files.load, listDir: dir => catalog.list(dir), onSkip: vi.fn() };
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

function load(options = {}) {
  const repo = new YamlTriggerConfigRepository({ saveFile: files.save, loadForUpdate: files.loadForUpdate, ...options });
  const registry = repo.loadRegistry(reader);
  return { repo, registry };
}

it('keeps legacy tag spellings and skipped rows when naming a tag in an existing yaml file', async () => {
  const tags = {
    '04_AA': { note: 'First', plex: 7, desk: { shader: 'quiet' }, extra: ['retain'] },
    '04_BB': { unregistered: { future: true } },
    cc: null,
  };
  files.save(base + '.yaml', tags);
  const saveFile = vi.fn(files.save);
  const repo = new YamlTriggerConfigRepository({ saveFile, loadForUpdate: files.loadForUpdate });
  repo.loadRegistry(reader);
  expect(reader.onSkip).toHaveBeenCalledTimes(2);
  await repo.setNfcNote('04:aa', 'Second', 'now');
  expect(saveFile).toHaveBeenCalledWith(base + '.yaml', expect.any(Object));
  expect(files.load(base + '.yaml')).toEqual({ ...tags, '04_AA': { ...tags['04_AA'], note: 'Second' } });
  expect(fs.existsSync(path.join(root, base + '.yml'))).toBe(false);
  await expect(repo.setNfcNote('04bb', 'Disallowed', 'later')).rejects.toThrow();
  expect(files.load(base)['04_BB']).toEqual(tags['04_BB']);
});

it('rejects a stale note without erasing hand edits or publishing the rejected note', async () => {
  files.save(base, { aa: { note: 'First' } });
  const observedStore = { record: vi.fn() };
  const repo = new YamlTriggerConfigRepository({ saveFile: files.save, loadForUpdate: files.loadForUpdate, observedStore });
  const registry = repo.loadRegistry(reader);
  const current = { aa: { note: 'Newer' }, bb: { note: 'Hand edit' } };
  files.save(base, current);
  await expect(repo.setNfcNote('aa', 'Stale', 'now')).rejects.toMatchObject({ code: 'STALE_REVISION' });
  expect(files.load(base)).toEqual(current);
  expect(registry.nfc.tags.aa.global.note).toBe('First');
  expect(observedStore.record).not.toHaveBeenCalled();
  await repo.refreshNfcTags();
  await repo.setNfcNote('aa', 'Confirmed', 'later');
  expect(files.load(base)).toEqual({ ...current, aa: { note: 'Confirmed' } });
});

it.each(['', 'null', '[]', 'private: [unfinished'])('refuses damaged bindings through the production router (%j)', async damaged => {
  const broadcast = vi.fn();
  const { triggerDispatchService, triggerConfig } = createTriggerApiRouter({
    deviceServices: { deviceService: {} }, wakeAndLoadService: {}, broadcast, logger: { error: vi.fn() },
    contentIdResolver: { resolve: id => id }, ...reader, saveFile: files.save, loadForUpdate: files.loadForUpdate,
  });
  const binding = path.join(root, base + '.yaml');
  fs.mkdirSync(path.dirname(binding), { recursive: true });
  fs.writeFileSync(binding, damaged);
  const result = await triggerDispatchService.setNote('desk', 'nfc', 'aa', 'Rejected');
  expect(result).toMatchObject({ ok: false, code: 'NOTE_WRITE_FAILED', error: expect.stringMatching(/repair|restore/i) });
  expect(result.error).not.toContain('private');
  expect(triggerConfig.nfc.tags).toEqual({});
  expect(broadcast).not.toHaveBeenCalled();
  expect(fs.readFileSync(binding, 'utf8')).toBe(damaged);
  expect(fs.existsSync(path.join(root, base + '.yml'))).toBe(false);
  expect(files.load('triggers/nfc.observed')).toBeNull();
});

it('does not reinsert missing tags retained for dispatch during a partial refresh', async () => {
  files.save(base, { aa: { note: 'First' } });
  const { repo } = load();
  fs.unlinkSync(path.join(root, base + '.yml'));
  await expect(repo.setNfcNote('aa', 'Stale', 'now')).rejects.toThrow();
  await repo.refreshNfcTags();
  expect(repo.describeNfcTag('aa').note).toBe('First');
  await expect(repo.setNfcNote('aa', 'Stale', 'now')).rejects.toThrow();
  expect(files.load(base)).toBeNull();
});

it('keeps failed changes out of memory and subsequent saves even when a writer returns false', async () => {
  files.save(base, { aa: { note: 'First' } });
  const saveFile = vi.fn(files.save).mockReturnValueOnce(false).mockRejectedValueOnce(Error('full'));
  const { repo } = load({ saveFile });
  await expect(repo.setNfcNote('aa', 'Rejected', 'now')).rejects.toThrow();
  await expect(repo.setNfcNote('bb', 'Rejected', 'now')).rejects.toThrow();
  expect(repo.describeNfcTag('aa').note).toBe('First');
  expect(repo.describeNfcTag('bb').known).toBe(false);
  await repo.setNfcNote('cc', 'Accepted', 'now');
  expect(files.load(base)).toEqual({ aa: { note: 'First' }, cc: { note: 'Accepted' } });
});

it('moves only the selected tag between groups and keeps their original extensions', async () => {
  files.save(base + '/books.yaml', { aa: { plex: 2 }, bb: null });
  files.save(base + '/unsorted.yaml', { cc: 'future' });
  const { repo } = load();
  expect(repo.describeNfcTag('aa').file).toBe('books.yaml');
  await expect(repo.removeNfcContent('aa', { scannedAt: 'now' })).resolves.toMatchObject({ file: 'unsorted.yaml' });
  expect(files.load(base + '/books.yaml')).toEqual({ bb: null });
  expect(files.load(base + '/unsorted.yaml')).toEqual({ cc: 'future', aa: { scanned_at: 'now' } });
  expect(reader.listDir(base)).toEqual(['books.yaml', 'unsorted.yaml']);
  await repo.setNfcContent('aa', { key: 'plex', value: 9 });
  expect(files.load(base + '/books.yaml')).toEqual({ bb: null, aa: { plex: 9 } });
  expect(files.load(base + '/unsorted.yaml')).toEqual({ cc: 'future' });
});

it('leaves a concurrent edit intact when rolling back a failed assignment move', async () => {
  files.save(base + '/cards', { aa: { school_learner: 'a' } });
  files.save(base + '/books', {});
  const newer = { bb: { plex: 8 } };
  const { repo } = load({ saveFile: (file, data) => {
    if (file.includes('/cards')) {
      files.save(base + '/books', newer);
      throw Error('full');
    }
    files.save(file, data);
  } });
  await expect(repo.setNfcContent('aa', { key: 'plex', value: 9 })).rejects.toThrow();
  expect(repo.describeNfcTag('aa').kind).toBe('person');
  expect(files.load(base + '/books')).toEqual(newer);
});

it('checks the curated copy before sweeping inbox stubs and leaves skipped rows intact', async () => {
  const inbox = { aa: { note: 'Stub' }, bb: null };
  files.save(base + '/books', { aa: { plex: 1 } });
  files.save(base + '/unsorted', inbox);
  const { repo } = load();
  files.save(base + '/books', {});
  await expect(repo.sweepInbox()).rejects.toThrow();
  expect(files.load(base + '/unsorted')).toEqual(inbox);
  files.save(base + '/books', { aa: { plex: 1 } });
  await expect(repo.sweepInbox()).resolves.toEqual({ swept: ['aa'] });
  expect(files.load(base + '/unsorted')).toEqual({ bb: null });
});

it('refuses to start a second layout after a grouped listing disappears during refresh', async () => {
  files.save(base + '/books', { aa: { plex: 1 } });
  const catalog = reader.listDir;
  let available = true;
  reader.listDir = dir => available ? catalog(dir) : [];
  const { repo } = load();
  available = false;
  await repo.refreshNfcTags();
  await expect(repo.setNfcNote('bb', 'Second', 'now')).rejects.toMatchObject({ code: 'STALE_REVISION' });
  expect(files.load(base)).toBeNull();
  expect(repo.describeNfcTag('aa').file).toBe('books.yml');
});

it('never sweeps or replaces a duplicate with more than inbox bookkeeping', async () => {
  const inbox = { aa: { note: 'Unmerged', custom: ['needed'] } };
  files.save(base + '/books', { aa: { plex: 1 } });
  files.save(base + '/unsorted', inbox);
  const { repo } = load();
  await expect(repo.sweepInbox()).rejects.toThrow();
  await expect(repo.removeNfcContent('aa', { scannedAt: 'now' })).rejects.toThrow();
  expect(files.load(base + '/unsorted')).toEqual(inbox);
  expect(files.load(base + '/books')).toEqual({ aa: { plex: 1 } });
});

it('keeps the original assignment if another writer replaces the destination mid-move', async () => {
  const original = { aa: { school_learner: 'a' } };
  files.save(base + '/cards', original);
  files.save(base + '/books', {});
  const newer = { bb: { plex: 8 } };
  const { repo } = load({ saveFile: (file, data) => {
    files.save(file, data);
    if (file.includes('/books')) files.save(base + '/books', newer);
  } });
  await expect(repo.setNfcContent('aa', { key: 'plex', value: 9 })).rejects.toThrow();
  expect(repo.describeNfcTag('aa').kind).toBe('person');
  expect(files.load(base + '/cards')).toEqual(original);
  expect(files.load(base + '/books')).toEqual(newer);
});

it('allows a first single-file note only when the group directory is genuinely missing', async () => {
  expect(reader.listDir(base)).toEqual([]);
  const { repo } = load();
  await repo.setNfcNote('aa', 'First', 'now');
  expect(files.load(base)).toEqual({ aa: { note: 'First' } });
});

it.each(['missing-target', 'nfc'])('does not start a conflicting single file through a broken group link to %s', target => {
  const dir = path.join(root, base);
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  fs.symlinkSync(target, dir);
  expect(() => load()).toThrow();
  expect(fs.readlinkSync(dir)).toBe(target);
  expect(files.load(base)).toBeNull();
});

it('surfaces unreadable listings at boot and blocks a later save without leaking the directory path', async () => {
  files.save(base + '/books', { aa: { plex: 1 } });
  const { repo } = load();
  const denied = Object.assign(new Error('private directory'), { code: 'EACCES' });
  const listing = vi.spyOn(fs, 'readdirSync').mockImplementation(() => { throw denied; });
  try {
    expect(() => reader.listDir(base)).toThrow(denied);
    expect(() => load()).toThrow();
    await expect(repo.setNfcNote('aa', 'Rejected', 'now')).rejects.toMatchObject({
      code: 'NFC_BINDINGS_UNREADABLE', message: expect.not.stringContaining('private'),
    });
  } finally { listing.mockRestore(); }
  expect(files.load(base + '/books')).toEqual({ aa: { plex: 1 } });
  expect(files.load(base)).toBeNull();
});
