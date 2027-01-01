import { afterEach, beforeEach, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parse } from 'yaml';
import { parseMidi } from 'midi-file';
import { FsJamCorderArchive } from '../../../__app_modules/learning/piano/server/adapters/jamcorder/FsJamCorderArchive.mjs';
import { parseMidiRecordingStone } from '../../../__backend/src/2_domains/midi/MidiRecordingStoneCodec.mjs';
import { seedRecorder } from '../../../tools/config/demo/recorder.mjs';

let work, mediaDir, root;
beforeEach(() => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'demo-recorder-'));
  mediaDir = path.join(work, 'media');
  root = path.join(mediaDir, 'midi/piano/log/jamcorder');
});
afterEach(() => fs.rmSync(work, { recursive: true, force: true }));

const tuesday = '2026-12-22T17:01:00-08:00';
const tick = (at, options = {}) => seedRecorder({
  dataDir: path.join(work, 'data'), mediaDir, today: at.slice(0, 10), now: new Date(at),
  timeZone: 'America/Los_Angeles', users: [{ id: 'mickey' }], ...options,
});
const archive = () => new FsJamCorderArchive({ configService: { getMediaDir: () => mediaDir } });
const file = day => path.join(root, day.slice(0, 4), day.slice(0, 7), day + ' 17.00.00.mid');
const index = () => path.join(root, '_index.yml');

it('archives one original key check per eligible day', async () => {
  expect(await tick('2026-12-22T16:59:59-08:00')).toEqual({ recordings: 3 });
  expect(archive().hasRecording('demo-key-2026-12-22')).toBe(false);
  expect(await tick(tuesday)).toEqual({ recordings: 1 });
  expect(archive().hasRecording('demo-key-2026-12-22')).toBe(true);
  const bytes = fs.readFileSync(file('2026-12-22'));
  const stone = parseMidiRecordingStone(bytes);
  expect(stone.recorderName).toMatch(/simulated/i);
  expect(stone.performerName).toBe('mickey');
  const { tracks } = parseMidi(bytes);
  expect(tracks).toHaveLength(1);
  expect(tracks[0].filter(event => event.type.startsWith('note'))).toMatchObject([
    { type: 'noteOn', noteNumber: 60 }, { type: 'noteOff', noteNumber: 60 },
  ]);
  fs.writeFileSync(file('2026-12-22'), 'edited');
  expect(await tick(tuesday)).toEqual({ recordings: 0 });
  expect(await tick('2026-12-23T17:01:00-08:00')).toEqual({ recordings: 0 });
  expect(fs.readFileSync(file('2026-12-22'), 'utf8')).toBe('edited');
  expect(fs.existsSync(path.join(work, 'data/users'))).toBe(false);
});

it('requires media and a learner and leaves dry runs untouched', async () => {
  expect(await tick(tuesday, { users: [{ id: 'olive' }] })).toEqual({ recordings: 0 });
  expect(await tick(tuesday, { mediaDir: undefined })).toEqual({ recordings: 0 });
  expect(await tick(tuesday, { dryRun: true })).toEqual({ recordings: 4 });
  expect(fs.readdirSync(work)).toEqual([]);
});

it('keeps occupied timestamps, existing IDs and unrelated records', async () => {
  fs.mkdirSync(path.dirname(file('2026-12-22')), { recursive: true });
  fs.writeFileSync(file('2026-12-22'), 'mine');
  fs.writeFileSync(index(), 'personal: other.mid\ndemo-key-2026-12-15: moved.mid\npiano: 2026/2026-12/2026-12-08 17.00.00.mid\n');
  expect(await tick(tuesday)).toEqual({ recordings: 1 });
  expect(fs.readFileSync(file('2026-12-22'), 'utf8')).toBe('mine');
  expect(archive().hasRecording('demo-key-2026-12-22')).toBe(false);
  expect(fs.existsSync(file('2026-12-15'))).toBe(false);
  expect(fs.existsSync(file('2026-12-08'))).toBe(false);
  expect(parse(fs.readFileSync(index(), 'utf8'))).toMatchObject({ personal: 'other.mid', 'demo-key-2026-12-15': 'moved.mid' });
});

it('does not replace a damaged index', async () => {
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(index(), 'broken: [');
  await expect(tick(tuesday)).rejects.toThrow();
  expect(fs.readFileSync(index(), 'utf8')).toBe('broken: [');
  expect(fs.readdirSync(root)).toEqual(['_index.yml']);
});

it('keeps local time over the fall clock change', async () => {
  await tick('2026-11-03T17:01:00-08:00');
  for (const [day, offset, utc] of [
    ['2026-10-27', -420, '2026-10-28T00:00:00Z'],
    ['2026-11-03', -480, '2026-11-04T01:00:00Z'],
  ]) {
    const stone = parseMidiRecordingStone(fs.readFileSync(file(day)));
    expect(stone.localOffsetMin).toBe(offset);
    expect(stone.unixtime).toBe(Date.parse(utc) / 1000);
  }
});

it('rejects a redirected archive before writing', async () => {
  const other = path.join(work, 'other');
  fs.mkdirSync(other);
  fs.mkdirSync(mediaDir);
  fs.symlinkSync(other, path.join(mediaDir, 'midi'));
  await expect(tick(tuesday)).rejects.toThrow();
  expect(fs.readdirSync(other)).toEqual([]);
});
