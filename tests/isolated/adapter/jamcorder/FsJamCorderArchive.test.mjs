// tests/isolated/adapter/jamcorder/FsJamCorderArchive.test.mjs
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtempSync, rmSync, existsSync, readFileSync, writeFileSync, mkdirSync, renameSync, statSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import fs from 'node:fs';
import { acquireExclusiveFileLock } from '#system/utils/exclusiveFileLock.mjs';
import path from 'node:path';
import { load } from 'js-yaml';
import { HarvestMidiRecordings } from '#apps/midi/HarvestMidiRecordings.mjs';
import { FsJamCorderArchive } from '../../../../__app_modules/learning/piano/server/adapters/jamcorder/FsJamCorderArchive.mjs';

let dir;
const cfg = () => ({ getMediaDir: () => dir });
const silent = { info() {}, warn() {}, error() {}, debug() {} };
const ref = { recordingId: '/JAMC/2001/s1/A.mid' };
const rel = '2001/2001-01/2001-01-02 18.17.40.mid';

beforeEach(() => { dir = mkdtempSync(path.join(tmpdir(), 'jamc-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

describe('FsJamCorderArchive', () => {
  it('saves the .mid at the nested rel path and records it in the index', async () => {
    const a = new FsJamCorderArchive({ configService: cfg(), logger: silent });
    expect(a.hasRecording(ref.recordingId)).toBe(false);
    const fixture = readFileSync(new URL('../../../fixtures/jamcorder/Jmx-A00005-Jan-02-2001.mid', import.meta.url));
    const receipt = await a.archiveRecording(ref, fixture);
    expect(receipt.archiveId).toBe(rel);
    const full = path.join(dir, 'midi/piano/log/jamcorder', rel);
    expect(existsSync(full)).toBe(true);
    expect(readFileSync(full)).toEqual(fixture);
    expect(a.hasRecording(ref.recordingId)).toBe(true);
  });

  it('a fresh instance sees the persisted index (dedup across runs)', async () => {
    const a1 = new FsJamCorderArchive({ configService: cfg(), logger: silent });
    const fixture = readFileSync(new URL('../../../fixtures/jamcorder/Jmx-A00005-Jan-02-2001.mid', import.meta.url));
    await a1.archiveRecording(ref, fixture);
    const a2 = new FsJamCorderArchive({ configService: cfg(), logger: silent });
    expect(a2.hasRecording(ref.recordingId)).toBe(true);
  });
});

const archive = () => new FsJamCorderArchive({ configService: cfg(), logger: silent });
const root = () => path.join(dir, 'midi/piano/log/jamcorder');
const index = () => path.join(root(), '_index.yml');
const other = { recordingId: '/JAMC/2001/s1/B.mid' };
const stone = extra => Buffer.from('jmxStoneHdr{"time":{"unixtime":978459460,"localOffset":0}}' + extra);

it('preserves earlier entries and distinct bytes from the same second across archive instances', async () => {
  const a = archive(), b = archive();
  expect(b.hasRecording(ref.recordingId)).toBe(false);
  const first = await a.archiveRecording(ref, stone('A'));
  const second = await b.archiveRecording(other, stone('B'));
  expect(second.archiveId).not.toBe(first.archiveId);
  expect(readFileSync(path.join(root(), first.archiveId))).toEqual(stone('A'));
  expect(readFileSync(path.join(root(), second.archiveId))).toEqual(stone('B'));
  expect(load(readFileSync(index(), 'utf8'))).toEqual({
    [ref.recordingId]: first.archiveId, [other.recordingId]: second.archiveId,
  });
  expect(await archive().archiveRecording(other, stone('B'))).toEqual(second);
  await expect(a.archiveRecording(ref, stone('different'))).rejects.toThrow();
});

it('refuses a damaged index and safely resumes after repair without adopting partial bytes', async () => {
  const a = archive();
  const first = await a.archiveRecording(ref, stone('A'));
  const original = readFileSync(index());
  for (const bad of ['broken: [', '[]', '', 'a: 3', 'a: ../outside.mid', '2001-01-01']) {
    writeFileSync(index(), bad);
    await expect(a.archiveRecording(other, stone('B'))).rejects.toThrow();
    expect(readFileSync(index(), 'utf8')).toBe(bad);
  }
  writeFileSync(index(), original);
  const partial = first.archiveId.replace('.mid', '-1.mid');
  writeFileSync(path.join(root(), partial), 'short');
  const second = await a.archiveRecording(other, stone('B'));
  expect(readFileSync(path.join(root(), partial), 'utf8')).toBe('short');
  expect(readFileSync(path.join(root(), second.archiveId))).toEqual(stone('B'));
  expect(archive().hasRecording(ref.recordingId)).toBe(true);
});

it('retains old index extensions and permissions and rejects ambiguous documents', async () => {
  mkdirSync(root(), { recursive: true });
  const legacy = path.join(root(), '_index.yaml');
  writeFileSync(legacy, 'legacy: old.mid\n', { mode: 0o600 });
  await archive().archiveRecording(ref, stone('A'));
  expect(statSync(legacy).mode & 0o777).toBe(0o600);
  expect(load(readFileSync(legacy, 'utf8'))).toMatchObject({ legacy: 'old.mid', [ref.recordingId]: expect.any(String) });
  expect(existsSync(index())).toBe(false);
  writeFileSync(index(), '{}');
  await expect(archive().archiveRecording(other, stone('B'))).rejects.toThrow();
});

it('does not remember a failed write or replace a dangling link', async () => {
  const a = archive();
  mkdirSync(root(), { recursive: true });
  symlinkSync('missing.yml', index());
  await expect(a.archiveRecording(ref, stone('A'))).rejects.toThrow();
  renameSync(index(), index() + '.saved');
  expect(a.hasRecording(ref.recordingId)).toBe(false);
  await a.archiveRecording(ref, stone('A'));
  expect(archive().hasRecording(ref.recordingId)).toBe(true);
});

it('keeps indexed filenames reserved even if their binary goes missing', async () => {
  const a = archive();
  const first = await a.archiveRecording(ref, stone('A'));
  const name = path.join(root(), first.archiveId);
  renameSync(name, name + '.bak');
  const second = await a.archiveRecording(other, stone('B'));
  expect(second.archiveId).not.toEqual(first.archiveId);
  expect(existsSync(name)).toBe(false);
  expect(a.hasRecording(ref.recordingId)).toBe(false);
  renameSync(name + '.bak', name);
  expect(a.hasRecording(ref.recordingId)).toBe(true);
});

it('refreshes an already warm index before each harvest, including an empty listing', async () => {
  const a = archive();
  await a.archiveRecording(ref, stone('A'));
  const source = { listRecordings: async () => [ref] };
  const job = new HarvestMidiRecordings({ source, archive: a, logger: silent });
  expect((await job.execute()).status).toBe('success');
  const original = readFileSync(index());
  writeFileSync(index(), 'broken: [');
  expect((await job.execute()).status).toBe('error');
  source.listRecordings = async () => [];
  expect((await job.execute()).status).toBe('error');
  writeFileSync(index(), original);
  expect((await job.execute()).status).toBe('success');
});

it('reuses only matching orphan bytes after the index fails to publish', async () => {
  const a = archive();
  const bytes = stone('failed-save');
  const original = fs.renameSync;
  const rename = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
    if (to === index()) throw Object.assign(new Error('interrupted'), { code: 'EIO' });
    return original(from, to);
  });
  try {
    await expect(a.archiveRecording(ref, bytes)).rejects.toMatchObject({ code: 'JAMCORDER_ARCHIVE_FAILED' });
  } finally {
    rename.mockRestore();
  }
  expect(a.hasRecording(ref.recordingId)).toBe(false);
  const { archiveId } = await a.archiveRecording(ref, bytes);
  expect(archiveId).toMatch(/\d\d\.\d\d\.\d\d\.mid$/);
  expect(readFileSync(path.join(root(), archiveId))).toEqual(bytes);
  expect(archive().hasRecording(ref.recordingId)).toBe(true);
});

it('leaves a competing harvest untouched and retries after its lock is released', async () => {
  mkdirSync(root(), { recursive: true });
  const lock = await acquireExclusiveFileLock(path.join(root(), '_index.lock'));
  const a = archive();
  try {
    await expect(a.archiveRecording(ref, stone('A'))).rejects.toMatchObject({ cause: { code: 'FILE_LOCK_HELD' } });
    expect(existsSync(index())).toBe(false);
  } finally {
    await lock.release();
  }
  await a.archiveRecording(ref, stone('A'));
  expect(archive().hasRecording(ref.recordingId)).toBe(true);
});
