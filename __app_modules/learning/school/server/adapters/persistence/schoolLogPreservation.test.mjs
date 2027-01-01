import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { YamlAttestationLog } from './YamlAttestationLog.mjs';
import { YamlEnrichmentLog } from './YamlEnrichmentLog.mjs';
import { YamlProgramDayBypassStore } from './YamlProgramDayBypassStore.mjs';
import { YamlReassignmentLog } from './YamlReassignmentLog.mjs';
import { YamlTeacherNotes } from './YamlTeacherNotes.mjs';

let root, options;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'school-logs-'));
  fs.mkdirSync(path.join(root, 'school/records'), { recursive: true });
  options = { configService: { getHouseholdPath: name => path.join(root, name) }, logger: { error: vi.fn() } };
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

const metadata = { imported: { revision: 2 } };
const previous = { id: 'old', extra: { reviewed: false } };
const correction = { by: 'teacher', at: '2026-09-01T12:00:00Z' };
const retraction = { id: 'ret_old', kind: 'retraction', retracts: 'old', ...correction };
const bypass = { operation: 'applied', bypassId: 'first', decidedBy: 'teacher', extra: { reviewed: true } };
const withdraw = { operation: 'retracted', bypassId: 'first' };
const read = file => yaml.load(fs.readFileSync(file, 'utf8'));

function seed(name, data = { entries: [previous] }) {
  const file = path.join(root, 'school/records', name + '.yml');
  fs.writeFileSync(file, yaml.dump(data));
  return file;
}

// A directory can still be writable while the file is unreadable. Simulate
// that distinction even on test runners that read through mode 000.
async function denyRead(file, run) {
  const original = fs.readFileSync(file);
  const readFile = fs.readFileSync;
  const spy = vi.spyOn(fs, 'readFileSync').mockImplementation((name, ...args) => {
    if (name === file) throw Object.assign(new Error('read denied'), { code: 'EACCES' });
    return readFile(name, ...args);
  });
  try { await run(); } finally { spy.mockRestore(); }
  expect(fs.readFileSync(file)).toEqual(original);
}

it('keeps signed attestations and file metadata when retracting a unit', async () => {
  const row = { ...previous, unitId: 'math', attestedBy: 'teacher' };
  const file = seed('attestations', { ...metadata, entries: [row] });
  const log = new YamlAttestationLog(options);
  await log.retract(row.id, correction);
  expect(read(file)).toEqual({ ...metadata, entries: [row, retraction] });
  expect(log.list()).toEqual([]);
});

it('refuses to retract an unreadable attestation', async () => {
  const log = new YamlAttestationLog(options);
  await denyRead(seed('attestations'), async () => {
    expect(log.list()).toEqual([]);
    await expect(log.retract('old', correction)).rejects.toThrow(/cannot be read/);
  });
});

it('preserves learner credits and enrichment metadata across appends', async () => {
  const row = { ...previous, learnerIds: ['first', 'second'], recordedBy: 'teacher' };
  const file = seed('enrichment', { ...metadata, entries: [row] });
  const log = new YamlEnrichmentLog(options);
  const next = { id: 'next', learnerIds: ['second'] };
  await log.append(next);
  expect(read(file)).toEqual({ ...metadata, entries: [row, next] });
  expect(log.list({ learnerId: 'first' })).toEqual([row]);
});

it('refuses to append to an unreadable enrichment log', async () => {
  const log = new YamlEnrichmentLog(options);
  await denyRead(seed('enrichment'), async () => {
    expect(log.list()).toEqual([]);
    await expect(log.append({ id: 'next' })).rejects.toThrow(/cannot be read/);
  });
});

it('keeps signed bypass fields in the flat ledger after retraction', async () => {
  const file = seed('program-day-bypasses', [bypass]);
  const store = new YamlProgramDayBypassStore(options);
  await store.append(withdraw);
  expect(read(file)).toEqual([bypass, withdraw]);
  expect(await store.active()).toEqual([]);
});

it('refuses to append to an unreadable bypass ledger and resumes after repair', async () => {
  const file = seed('program-day-bypasses', [bypass]);
  const store = new YamlProgramDayBypassStore(options);
  await denyRead(file, async () => {
    expect(await store.active()).toEqual([]);
    await expect(store.append(withdraw)).rejects.toThrow(/cannot be read/);
  });
  await store.append(withdraw);
  expect(read(file)).toEqual([bypass, withdraw]);
});

it('keeps previous evidence moves and extra audit fields in order', async () => {
  const row = { ...previous, fromLearnerId: 'first', toLearnerId: 'second' };
  const file = seed('reassignments', { ...metadata, entries: [row] });
  const log = new YamlReassignmentLog(options);
  const next = { fromLearnerId: 'second', toLearnerId: 'third' };
  await log.append(next);
  expect(read(file)).toEqual({ ...metadata, entries: [row, next] });
});

it('refuses to append to an unreadable reassignment trail', async () => {
  const log = new YamlReassignmentLog(options);
  await denyRead(seed('reassignments'), async () => {
    expect(log.list()).toEqual([]);
    await expect(log.append({ fromLearnerId: 'first' })).rejects.toThrow(/cannot be read/);
  });
});

it('preserves older notes and extra fields when withdrawing a note', async () => {
  const row = { ...previous, from: 'teacher', note: 'Try again' };
  const file = seed('teacher-notes', { ...metadata, entries: [row] });
  const log = new YamlTeacherNotes(options);
  await log.retract(row.id, correction);
  expect(read(file)).toEqual({ ...metadata, entries: [row, retraction] });
  expect(log.list({ includeRetracted: true })[0]).toMatchObject({ ...row, retracted: true });
});

it('refuses to append to unreadable teacher notes', async () => {
  const log = new YamlTeacherNotes(options);
  await denyRead(seed('teacher-notes'), async () => {
    expect(log.list()).toEqual([]);
    await expect(log.append({ id: 'next' })).rejects.toThrow(/cannot be read/);
  });
});

const stores = [
  ['attestations', YamlAttestationLog],
  ['enrichment', YamlEnrichmentLog],
  ['program-day-bypasses', YamlProgramDayBypassStore],
  ['reassignments', YamlReassignmentLog],
  ['teacher-notes', YamlTeacherNotes],
];

it.each(stores)('protects malformed %s files and accepts a new entry after repair', async (name, Store) => {
  const flat = Store === YamlProgramDayBypassStore;
  const store = new Store(options);
  const file = seed(name);
  const entry = flat ? bypass : previous;
  for (const text of ['[', '', 'null', 'false', '{}', flat ? 'entries: []' : '[]', flat ? '[null]' : 'entries: [null]']) {
    fs.writeFileSync(file, text);
    await expect(store.append(entry)).rejects.toThrow(/cannot be read/);
    expect(fs.readFileSync(file, 'utf8')).toBe(text);
    expect(await store.list()).toEqual([]);
  }
  fs.writeFileSync(file, flat ? '[]' : 'entries: []');
  await store.append(entry);
  expect(await store.list()).toEqual([entry]);
});

it.each(stores)('does not replace a dangling link for %s', async (name, Store) => {
  const file = path.join(root, 'school/records', name + '.yml');
  fs.symlinkSync('missing.yml', file);
  const store = new Store(options);
  await expect(store.append(previous)).rejects.toThrow(/cannot be read/);
  expect(fs.readlinkSync(file)).toBe('missing.yml');
});

it.each(stores)('only appends records to %s and resolves one destination per write', async (name, Store) => {
  const getHouseholdPath = vi.fn(options.configService.getHouseholdPath);
  const store = new Store({ ...options, configService: { getHouseholdPath } });
  const entry = Store === YamlProgramDayBypassStore ? bypass : previous;
  await store.append(entry);
  expect(getHouseholdPath).toHaveBeenCalledTimes(1);
  await expect(store.append(null)).rejects.toThrow();
  expect(await store.list()).toEqual([entry]);
});
