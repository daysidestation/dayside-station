import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { it, expect, onTestFinished, vi } from 'vitest';
import { HouseholdYamlDocumentStore } from '#adapters/persistence/yaml/HouseholdYamlDocumentStore.mjs';
import { createTriggerApiRouter } from '../composition/triggerApi.mjs';
import { YamlNfcUsageStore } from './YamlNfcUsageStore.mjs';

it('failedEventsDoNotPromote', async () => {
  const data = {};
  const disk = { loadFile: path => data[path], saveFile: (path, value) => { data[path] = value; } };
  const store = new YamlNfcUsageStore(disk);
  const write = (atMs, outcome, uid = '04aa') => store.recordUse({ uid, eventId: String(atMs), reader: 'room', kind: 'content', atMs, outcome });
  const usageFor = uid => store.usageFor(uid);
  await Promise.all([write(2000,'dispatched'), write(3000,'failed'), write(1000,'previewed'), write(2000,'dispatched','04:aa')]);
  expect(usageFor('04:aa').events.map(e => e.outcome)).toEqual(['failed','dispatched','previewed'])
  expect(usageFor('04aa').lastUsedAtMs).toBe(2000)
  for (let i = 0; i < 25; i++) await write(4000+i, 'failed');
  const reopened = new YamlNfcUsageStore(disk);
  expect(reopened.usageFor('04aa').events).toHaveLength(20)
  expect(reopened.usageFor('04aa').lastUsedAtMs).toBe(2000);
  const beforeRetry = reopened.usageFor('04aa');
  await reopened.recordUse({ uid: '04:aa', eventId: '2000', reader: 'room', kind: 'content', outcome: 'dispatched', atMs: 602000 });
  expect(reopened.usageFor('04aa')).toEqual(beforeRetry);
  await reopened.recordUse({ uid: '04:aa', eventId: '2000', reader: 'room', kind: 'content', outcome: 'dispatched', atMs: 602001 });
  expect(reopened.usageFor('04aa').lastUsedAtMs).toBe(602001);
  await write(5,'failed','04bb');
  expect(usageFor('04bb').lastUsedAtMs).toBeNull()
});

const base = 'triggers/state/nfc-usage';
const first = { eventId: 'first', atMs: 10, reader: 'desk', outcome: 'previewed', kind: 'content' };
const next = { ...first, uid: '04:AA', eventId: 'second', atMs: 20, outcome: 'dispatched' };
const row = { lastUsedAtMs: 10, lastReader: 'desk', events: [first], note: 'keep' };

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nfc-usage-'));
  onTestFinished(() => fs.rmSync(root, { recursive: true, force: true }));
  const documents = new HouseholdYamlDocumentStore({ householdDirectory: root });
  documents.save('triggers/sources', { desk: { modality: 'nfc', target: 'display', action: 'play' } });
  const warn = vi.fn();
  const disk = { loadFile: documents.load, loadForUpdate: documents.loadForUpdate, saveFile: documents.save };
  const open = () => createTriggerApiRouter({
    deviceServices: { deviceService: {} }, wakeAndLoadService: {}, contentIdResolver: { resolve: id => id },
    logger: { warn }, broadcast: vi.fn(), ...disk,
  }).nfcUsage;
  return { documents, disk, open, warn, yml: path.join(root, base + '.yml'), yaml: path.join(root, base + '.yaml') };
}

it('retains the current usage file and replay history when a stale reader records another tap', async () => {
  const { documents, disk, open, yml, yaml } = fixture();
  documents.save(base + '.yaml', { '04_AA': row });
  fs.chmodSync(yaml, 0o600);
  const usage = new YamlNfcUsageStore(disk);
  expect(usage.usageFor('04aa').events).toEqual([first]);
  await usage.recordUse({ uid: '04aa', ...first });
  expect(fs.existsSync(yml)).toBe(false);
  const replay = { eventId: 'earlier', reader: 'desk', atMs: 5, extension: 'retain' };
  documents.save(base + '.yaml', { '04_AA': { ...row, replayIds: [replay], note: 'newer' }, bb: row });
  await usage.recordUse(next);
  expect(fs.existsSync(yml)).toBe(false);
  expect(fs.statSync(yaml).mode & 0o777).toBe(0o600);
  const saved = documents.load(base);
  expect(saved.bb).toEqual(row);
  expect(saved['04_AA']).toMatchObject({ note: 'newer', lastUsedAtMs: 20, replayIds: [replay, {
    eventId: 'second', reader: 'desk', atMs: 20,
  }] });
  const reopened = open();
  await reopened.recordUse({ ...next, eventId: 'earlier', atMs: 21 });
  expect(reopened.usageFor('04aa').events.map(event => event.eventId)).toEqual(['second', 'first']);
  expect(documents.load(base)).toEqual(saved);
});

it('appends to the chosen yaml file without losing another reader’s newer events', async () => {
  const { documents, open, yml } = fixture();
  documents.save(base + '.yaml', { '04aa': row });
  const usage = open();
  expect(usage.usageFor('04aa').events).toEqual([first]);
  await open().recordUse({ ...next, reader: 'other', eventId: 'other', atMs: 15 });
  await usage.recordUse(next);
  expect(fs.existsSync(yml)).toBe(false);
  expect(documents.load(base + '.yaml')['04aa'].events.map(event => event.eventId))
    .toEqual(['second', 'other', 'first']);
});

it('refuses damaged or conflicting NFC usage history despite a warm cache and resumes after repair', async () => {
  const { documents, disk, open, warn, yml, yaml } = fixture();
  const usage = open();
  await usage.recordUse({ ...first, uid: '04aa' });
  const store = new YamlNfcUsageStore(disk);
  expect(store.usageFor('04aa').events).toEqual([first]);
  const original = fs.readFileSync(yml, 'utf8');
  for (const damaged of ['', 'null', '[]', 'private: [', '04aa: false', '04aa: {events: [null]}',
    JSON.stringify({ '04aa': { ...row, replayIds: [{ reader: 'desk', eventId: 'prior' }] } }),
    JSON.stringify({ '04aa': row, '04:aa': row })]) {
    fs.writeFileSync(yml, damaged);
    warn.mockClear();
    await expect(store.recordUse(next)).rejects.toThrow();
    await expect(usage.recordUse(next)).resolves.toBeUndefined();
    expect(fs.readFileSync(yml, 'utf8')).toBe(damaged);
    expect(warn).toHaveBeenCalledWith('nfc.usage.write_failed');
    expect(usage.usageFor('04aa').events).toEqual([first]);
  }
  fs.writeFileSync(yml, original);
  documents.save(base + '.yaml', { bb: row });
  await expect(store.recordUse(next)).rejects.toThrow();
  await usage.recordUse(next);
  expect(fs.readFileSync(yml, 'utf8')).toBe(original);
  expect(documents.load(base + '.yaml')).toEqual({ bb: row });
  fs.unlinkSync(yaml);
  await store.recordUse(next);
  expect(open().usageFor('04aa').events.map(event => event.eventId)).toEqual(['second', 'first']);
});

it('does not publish a refused or unreadable usage update to the cache', async () => {
  const saveFile = vi.fn(() => false);
  const loadForUpdate = vi.fn(() => ({ path: base, value: { '04aa': row } }));
  const store = new YamlNfcUsageStore({ loadFile: () => ({ '04aa': row }), loadForUpdate, saveFile });
  expect(store.usageFor('04aa').events).toEqual([first]);
  loadForUpdate.mockImplementationOnce(() => { throw new Error('read refused'); });
  await expect(store.recordUse(next)).rejects.toThrow();
  expect(saveFile).not.toHaveBeenCalled();
  await expect(store.recordUse(next)).rejects.toThrow();
  expect(store.usageFor('04aa').events).toEqual([first]);
});

it('refuses a dangling history link until the missing file is restored', async () => {
  const { documents, open, warn, yml, yaml } = fixture();
  fs.mkdirSync(path.dirname(yml), { recursive: true });
  fs.symlinkSync(yaml, yml);
  const usage = open();
  await usage.recordUse(next);
  expect(warn).toHaveBeenCalledWith('nfc.usage.write_failed');
  expect(fs.readlinkSync(yml)).toBe(yaml);
  expect(fs.existsSync(yaml)).toBe(false);
  fs.unlinkSync(yml);
  documents.save(base, { '04aa': row });
  await usage.recordUse(next);
  expect(usage.usageFor('04aa').events.map(event => event.eventId)).toEqual(['second', 'first']);
});
