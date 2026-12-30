import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import { YamlEntropyReader } from './YamlEntropyReader.mjs';

const logger = { warn: vi.fn() };
const DAYS = { '2026-01-01': { kg: 1 }, '2026-01-02': { kg: 2 } };

function reader({ load, signature, ...rest }) {
  const userLoadFile = vi.fn(load);
  return {
    userLoadFile,
    reader: new YamlEntropyReader({ io: { userLoadFile, ...(signature ? { userFileSignature: signature } : {}) }, logger, ...rest }),
  };
}

describe('YamlEntropyReader', () => {
  it('reads an unchanged history file once, however often the report asks', async () => {
    const t = reader({ load: () => DAYS, signature: () => 'same' });
    const first = await t.reader.readLatestObservation('user', 'weight');
    expect(await t.reader.readLatestObservation('user', 'weight')).toEqual(first);
    expect(first).toMatchObject({ date: '2026-01-02', data: { kg: 2 } });
    expect(t.userLoadFile).toHaveBeenCalledTimes(1);
  });

  it('reads the file again as soon as it changes', async () => {
    let days = DAYS; let mark = 'a';
    const t = reader({ load: () => days, signature: () => mark });
    await t.reader.readLatestObservation('user', 'weight');
    days = { ...DAYS, '2026-01-03': { kg: 3 } }; mark = 'b';
    expect((await t.reader.readLatestObservation('user', 'weight')).date).toBe('2026-01-03');
  });

  it('keeps users, sources and options apart', async () => {
    const t = reader({ load: (user, id) => ({ '2026-01-01': { user, id, extra: 1 }, '2026-01-02': { user, id } }), signature: () => 'same' });
    expect((await t.reader.readLatestObservation('a', 'x')).data).toMatchObject({ user: 'a', id: 'x' });
    expect((await t.reader.readLatestObservation('b', 'x')).data).toMatchObject({ user: 'b', id: 'x' });
    expect((await t.reader.readLatestObservation('a', 'y')).data).toMatchObject({ user: 'a', id: 'y' });
    expect((await t.reader.readLatestObservation('a', 'x', { checkField: 'extra' })).date).toBe('2026-01-01');
  });

  it('never remembers an answer it could not read, or a file it cannot identify', async () => {
    let days = null;
    const failed = reader({ load: () => days, signature: () => 'same' });
    expect(await failed.reader.readLatestObservation('user', 'weight')).toBeNull();
    days = DAYS;
    expect((await failed.reader.readLatestObservation('user', 'weight')).date).toBe('2026-01-02');

    const unknown = reader({ load: () => DAYS, signature: () => null });
    await unknown.reader.readLatestObservation('user', 'weight');
    await unknown.reader.readLatestObservation('user', 'weight');
    expect(unknown.userLoadFile).toHaveBeenCalledTimes(2);
  });

  it('covers the archive path too', async () => {
    const getMostRecentTimestamp = vi.fn(() => ({ timestamp: 1, date: '2026-01-02' }));
    const t = reader({ load: () => DAYS, signature: () => 'same', archiveService: { isArchiveEnabled: () => true, getMostRecentTimestamp } });
    await t.reader.readLatestObservation('user', 'lastfm');
    await t.reader.readLatestObservation('user', 'lastfm');
    expect(getMostRecentTimestamp).toHaveBeenCalledTimes(1);
  });

  it('gets a file key from DataService that changes with each write and is null for a missing file', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'entropy-key-'));
    const { user } = new DataService({ configService: { getDataDir: () => root, getHeadOfHousehold: () => 'user' } });
    expect(user.signature('lifelog/weight', 'user')).toBeNull();
    user.write('lifelog/weight', DAYS, 'user');
    const before = user.signature('lifelog/weight', 'user');
    expect(before).toBeTruthy();
    expect(user.signature('lifelog/weight', 'user')).toBe(before);
    user.write('lifelog/weight', { ...DAYS, '2026-01-03': { kg: 3 } }, 'user');
    expect(user.signature('lifelog/weight', 'user')).not.toBe(before);
  });
});
