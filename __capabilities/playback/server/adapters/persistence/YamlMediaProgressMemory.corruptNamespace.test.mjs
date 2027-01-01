// @vitest-environment node
// One YAML file holds the progress of many items. These tests pin two rules:
// a namespace that could not be read as a mapping is never rewritten (SD05.2),
// and rows written before the canonical field names still read as real
// progress (SD05.5).
import { describe, test, expect, vi, afterEach, beforeEach } from 'vitest';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, chmodSync, readFileSync, readdirSync, statSync, existsSync,
  renameSync, utimesSync, symlinkSync, readlinkSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import yaml from 'js-yaml';
import { YamlMediaProgressMemory } from './YamlMediaProgressMemory.mjs';
import { MediaProgress } from '../../../../content-catalog/server/domain/entities/MediaProgress.mjs';

const progress = (contentId, playhead = 42) => new MediaProgress({ contentId, playhead, duration: 600 });
const notRoot = process.getuid?.() !== 0;

describe('YamlMediaProgressMemory and a namespace it cannot trust (SD05.2)', () => {
  let dir;
  let file;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'progress-corrupt-'));
    mkdirSync(join(dir, 'plex'));
    file = join(dir, 'plex', 'shows.yml');
  });
  afterEach(() => {
    try { chmodSync(join(dir, 'plex'), 0o755); } catch { /* already gone */ }
    rmSync(dir, { recursive: true, force: true });
  });

  const wrongShapes = [
    ['malformed YAML', 'plex:1:\n  playhead: [10\n plex:2: {\n'],
    ['an empty file', ''],
    ['a null document', 'null\n'],
    ['a list', '- playhead: 10\n- playhead: 20\n'],
    ['a scalar', 'just text\n'],
    ['a date', '2026-01-01\n'],
    ['a binary document', '!!binary aGVsbG8=\n'],
  ];

  for (const [label, content] of wrongShapes) {
    test(`a progress report over ${label} fails and leaves the file alone`, async () => {
      writeFileSync(file, content);
      const before = { bytes: readFileSync(file), mtimeMs: statSync(file).mtimeMs };
      const memory = new YamlMediaProgressMemory({ basePath: dir });
      await expect(memory.saveProgress(progress('plex:9'), 'plex/shows')).rejects.toThrow(/plex\/shows/);
      expect(() => memory.updateStudyProgress('plex:9', 'plex/shows', () => ({ playhead: 1 }))).toThrow(/plex\/shows/);
      expect(readFileSync(file).equals(before.bytes)).toBe(true);
      expect(statSync(file).mtimeMs).toBe(before.mtimeMs);
      expect(readdirSync(join(dir, 'plex'))).toEqual(['shows.yml']);
    });

    test(`reading ${label} lists nothing and does not throw`, async () => {
      writeFileSync(file, content);
      const memory = new YamlMediaProgressMemory({ basePath: dir });
      expect(await memory.listProgress('plex/shows')).toEqual([]);
      expect(await memory.findProgress('plex:1', 'plex/shows')).toBeNull();
      expect(await memory.listSourceProgress('plex')).toEqual([]);
      expect(await memory.listAllProgress()).toEqual([]);
    });
  }

  const wrongRecords = [
    ['a date record', "'plex:1': 2026-01-01\n"],
    ['a binary record', "'plex:1': !!binary aGVsbG8=\n"],
    ['a list record', "'plex:1': [a, b]\n"],
    ['a scalar record', "'plex:1': just text\n"],
    ['a list in place of the spots map', "'plex:1': {playhead: 10, spots: [a, b]}\n"],
    ['a date in place of a screen spot', "'plex:1': {playhead: 10, spots: {tv: 2026-01-01}}\n"],
    ['a date undo', "'plex:1': {playhead: 10, studyUndo: 2026-01-01}\n"],
    ['a binary undo', "'plex:1': {playhead: 10, studyUndo: !!binary aGVsbG8=}\n"],
    ['a date in place of the earlier record', "'plex:1': {playhead: 10, studyUndo: {token: t, before: 2026-01-01}}\n"],
    ['a binary in place of the earlier record', "'plex:1': {playhead: 10, studyUndo: {token: t, before: !!binary aGVsbG8=}}\n"],
  ];

  for (const [label, content] of wrongRecords) {
    test.each(['playback', 'spots'])('%s cannot replace ' + label, async writer => {
      const source = `${content}'plex:2': {playhead: 20, duration: 600}\n`;
      writeFileSync(file, source);
      const memory = new YamlMediaProgressMemory({ basePath: dir });
      const write = writer === 'playback'
        ? memory.saveProgress(progress('plex:1'), 'plex/shows')
        : memory.updateSpots('plex:1', 'plex/shows', () => ({ spots: {} }));
      await expect(write).rejects.toMatchObject({ code: 'PROGRESS_NAMESPACE_CORRUPT' });
      expect(readFileSync(file, 'utf8')).toBe(source);
      expect(readdirSync(join(dir, 'plex'))).toEqual(['shows.yml']);
    });

    test(`a study update over ${label} fails and changes neither the file nor what is read`, async () => {
      writeFileSync(file, `${content}'plex:2': {playhead: 20, duration: 600}\n`);
      const before = { bytes: readFileSync(file), mtimeMs: statSync(file).mtimeMs };
      const memory = new YamlMediaProgressMemory({ basePath: dir });
      const listed = (await memory.listProgress('plex/shows')).map(p => [p.contentId, p.playhead]);
      const update = vi.fn(previous => ({ ...previous, studyVerse: 7 }));
      expect(() => memory.updateStudyProgress('plex:1', 'plex/shows', update))
        .toThrow(expect.objectContaining({ code: 'PROGRESS_NAMESPACE_CORRUPT' }));
      expect(update).not.toHaveBeenCalled();
      expect(readFileSync(file).equals(before.bytes)).toBe(true);
      expect(statSync(file).mtimeMs).toBe(before.mtimeMs);
      expect(readdirSync(join(dir, 'plex'))).toEqual(['shows.yml']);
      expect((await memory.listProgress('plex/shows')).map(p => [p.contentId, p.playhead])).toEqual(listed);
      expect(listed).toContainEqual(['plex:2', 20]);
    });
  }

  test('a household listing skips non-mapping rows and keeps the readable items', async () => {
    writeFileSync(file, "'plex:1': 2026-01-01\n'plex:2': {playhead: 20}\n'plex:3': !!binary aGVsbG8=\n'plex:4': [a, b]\n");
    const memory = new YamlMediaProgressMemory({ basePath: dir });
    expect((await memory.listAllProgress()).map(({ progress }) => progress.contentId)).toEqual(['plex:2']);
  });

  test('a sync replacement with unchanged size and mtime cannot be overwritten from cached progress', async () => {
    const source = "'plex:1': {playhead: 10}\n";
    const damaged = '['.padEnd(source.length);
    const timestamp = new Date('2026-01-01T00:00:00Z');
    writeFileSync(file, source);
    utimesSync(file, timestamp, timestamp);
    const memory = new YamlMediaProgressMemory({ basePath: dir });
    expect((await memory.findProgress('plex:1', 'plex/shows')).playhead).toBe(10);
    writeFileSync(file + '.new', damaged);
    utimesSync(file + '.new', timestamp, timestamp);
    renameSync(file + '.new', file);
    await expect(memory.saveProgress(progress('plex:2'), 'plex/shows')).rejects.toMatchObject({ code: 'PROGRESS_NAMESPACE_CORRUPT' });
    expect(readFileSync(file, 'utf8')).toBe(damaged);
    expect(await memory.listProgress('plex/shows')).toEqual([]);
  });

  test('a missing link target does not authorize replacing the link with a new namespace', async () => {
    symlinkSync('not-synced.yml', file);
    const memory = new YamlMediaProgressMemory({ basePath: dir });
    await expect(memory.saveProgress(progress('plex:2'), 'plex/shows')).rejects.toThrow();
    expect(readlinkSync(file)).toBe('not-synced.yml');
  });

  test('a synced repair with matching timestamps clears a cached failure on the next read', async () => {
    const source = "'plex:1': {playhead: 10}\n";
    const timestamp = new Date('2026-01-01T00:00:00Z');
    writeFileSync(file, '['.padEnd(source.length));
    utimesSync(file, timestamp, timestamp);
    const memory = new YamlMediaProgressMemory({ basePath: dir });
    expect(await memory.listProgress('plex/shows')).toEqual([]);
    writeFileSync(file + '.new', source);
    utimesSync(file + '.new', timestamp, timestamp);
    renameSync(file + '.new', file);
    expect(await memory.findProgress('plex:1', 'plex/shows')).toMatchObject({ playhead: 10 });
  });

  test('an atomic playback save keeps the file private', async () => {
    writeFileSync(file, "'plex:1': {playhead: 10}\n");
    chmodSync(file, 0o600);
    const memory = new YamlMediaProgressMemory({ basePath: dir });
    await memory.saveProgress(progress('plex:1'), 'plex/shows');
    expect(statSync(file).mode & 0o777).toBe(0o600);
  });

  test('a rejected study update and cancelled spot edit leave nested cached values alone', async () => {
    const source = "'plex:1': {playhead: 10, spots: {tv: {playhead: 8}}}\n";
    writeFileSync(file, source);
    const memory = new YamlMediaProgressMemory({ basePath: dir });
    expect(() => memory.updateStudyProgress('plex:1', 'plex/shows', record => {
      record.playhead = 99;
      record.spots.tv.playhead = 98;
      throw new Error('cancelled');
    })).toThrow('cancelled');
    expect(await memory.findProgress('plex:1', 'plex/shows')).toMatchObject({ playhead: 10, spots: { tv: { playhead: 8 } } });
    expect(await memory.updateSpots('plex:1', 'plex/shows', record => {
      record.spots.tv.playhead = 97;
      return null;
    })).toBe(false);
    expect(await memory.findProgress('plex:1', 'plex/shows')).toMatchObject({ spots: { tv: { playhead: 8 } } });
    expect(readFileSync(file, 'utf8')).toBe(source);
  });

  test('a study update treats a missing file, a missing record and an empty record as nothing yet', () => {
    const memory = new YamlMediaProgressMemory({ basePath: dir });
    const seen = [];
    const keep = previous => { seen.push(previous); return undefined; };
    const write = previous => { seen.push(previous); return { playhead: 1 }; };

    expect(memory.updateStudyProgress('plex:1', 'plex/shows', keep)).toBe(false);
    expect(existsSync(file)).toBe(false);
    expect(memory.updateStudyProgress('plex:1', 'plex/shows', write)).toBe(true);
    expect(yaml.load(readFileSync(file, 'utf8'))).toEqual({ 'plex:1': { playhead: 1 } });

    writeFileSync(file, "'plex:1': {playhead: 1}\n'plex:3':\n");
    const fresh = new YamlMediaProgressMemory({ basePath: dir });
    expect(fresh.updateStudyProgress('plex:2', 'plex/shows', write)).toBe(true);
    expect(fresh.updateStudyProgress('plex:3', 'plex/shows', write)).toBe(true);
    expect(seen).toEqual([null, null, null, null]);
    expect(yaml.load(readFileSync(file, 'utf8'))).toEqual({
      'plex:1': { playhead: 1 }, 'plex:2': { playhead: 1 }, 'plex:3': { playhead: 1 },
    });
  });

  test('a read of the corrupt file first does not make the next write succeed', async () => {
    writeFileSync(file, '- not\n- a mapping\n');
    const memory = new YamlMediaProgressMemory({ basePath: dir });
    await memory.listProgress('plex/shows');
    await expect(memory.saveProgress(progress('plex:9'), 'plex/shows')).rejects.toThrow();
    expect(readFileSync(file, 'utf8')).toBe('- not\n- a mapping\n');
  });

  test('a missing namespace file is created', async () => {
    const memory = new YamlMediaProgressMemory({ basePath: dir });
    await memory.saveProgress(progress('plex:9'), 'plex/shows');
    expect(Object.keys(yaml.load(readFileSync(file, 'utf8')))).toEqual(['plex:9']);
  });

  test.skipIf(!notRoot)('a write that cannot commit fails, and the cache still matches the disk', async () => {
    writeFileSync(file, yaml.dump({ 'plex:1': { playhead: 10, duration: 600 } }));
    const memory = new YamlMediaProgressMemory({ basePath: dir });
    expect((await memory.listProgress('plex/shows')).map(p => p.contentId)).toEqual(['plex:1']);

    chmodSync(join(dir, 'plex'), 0o555); // the staged file cannot be created
    await expect(memory.saveProgress(progress('plex:2'), 'plex/shows')).rejects.toThrow();
    expect(() => memory.updateStudyProgress('plex:3', 'plex/shows', () => ({ playhead: 1 }))).toThrow();
    await expect(memory.updateSpots('plex:1', 'plex/shows', () => ({ spots: { tv: { playhead: 5 } } }))).rejects.toThrow();

    expect((await memory.listProgress('plex/shows')).map(p => p.contentId)).toEqual(['plex:1']);
    expect(await memory.findProgress('plex:2', 'plex/shows')).toBeNull();
    expect((await memory.findProgress('plex:1', 'plex/shows')).spots).toBeUndefined();

    chmodSync(join(dir, 'plex'), 0o755);
    const fresh = new YamlMediaProgressMemory({ basePath: dir });
    const reloaded = await fresh.listProgress('plex/shows');
    expect(reloaded.map(p => [p.contentId, p.playhead])).toEqual([['plex:1', 10]]);
  });

  test('a conflicted copy beside the real file is not read as a library', async () => {
    writeFileSync(file, yaml.dump({ 'plex:1': { playhead: 10, duration: 600 } }));
    writeFileSync(join(dir, 'plex', "shows (laptop's conflicted copy 2026-01-02).yml"), '- playhead: 99\n');
    const memory = new YamlMediaProgressMemory({ basePath: dir });
    expect((await memory.listSourceProgress('plex')).map(p => p.contentId)).toEqual(['plex:1']);
  });
});

describe('YamlMediaProgressMemory and rows from before the canonical names (SD05.5)', () => {
  let dir;
  let file;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'progress-legacy-'));
    file = join(dir, 'talks.yml');
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  test('seconds, mediaDuration and time read as playhead, duration and lastPlayed', async () => {
    writeFileSync(file, yaml.dump({ 'talk:1': { seconds: 40, mediaDuration: 100, time: '2024-03-04 05:06:07', title: 'old' } }));
    const memory = new YamlMediaProgressMemory({ basePath: dir });
    const first = await memory.findProgress('talk:1', 'talks');
    expect([first.playhead, first.duration, first.lastPlayed]).toEqual([40, 100, '2024-03-04 05:06:07']);
    const second = await new YamlMediaProgressMemory({ basePath: dir }).findProgress('talk:1', 'talks');
    expect([second.playhead, second.duration, second.lastPlayed]).toEqual([40, 100, '2024-03-04 05:06:07']);
    expect(existsSync(`${file}.pre-canonical.bak`)).toBe(false); // reading converts nothing on disk
  });

  test('a canonical value wins over a legacy one, zero included', async () => {
    writeFileSync(file, yaml.dump({ 'talk:1': { playhead: 0, seconds: 40, duration: 100, mediaDuration: 999, lastPlayed: '2025-01-01 00:00:00', time: '2024-01-01 00:00:00' } }));
    const found = await new YamlMediaProgressMemory({ basePath: dir }).findProgress('talk:1', 'talks');
    expect([found.playhead, found.duration, found.lastPlayed]).toEqual([0, 100, '2025-01-01 00:00:00']);
  });

  test('a study update keeps old names, unquoted dates, unknown fields and the other rows', () => {
    writeFileSync(file, [
      "'talk:1':",
      '  seconds: 40',
      '  mediaDuration: 100',
      '  time: 2024-03-04 05:06:07',
      '  note: kept',
      '  studyUndo: {token: t, before: {seconds: 10, time: 2024-03-03, note: earlier}}',
      "'talk:2': {seconds: 5, time: 2024-02-02, note: other}",
      "'talk:3': {playhead: 9, studyUndo: {token: t, before: null}}",
      '',
    ].join('\n'));
    const original = yaml.load(readFileSync(file, 'utf8'));
    expect(original['talk:1'].time).toBeInstanceOf(Date);
    const memory = new YamlMediaProgressMemory({ basePath: dir });

    memory.updateStudyProgress('talk:1', 'talks', previous => ({ ...previous, studyVerse: 7 }));
    expect(yaml.load(readFileSync(file, 'utf8'))).toEqual({ ...original, 'talk:1': { ...original['talk:1'], studyVerse: 7 } });

    memory.updateStudyProgress('talk:1', 'talks', previous => previous.studyUndo.before);
    memory.updateStudyProgress('talk:3', 'talks', previous => previous.studyUndo.before);
    expect(yaml.load(readFileSync(file, 'utf8'))).toEqual({
      'talk:1': { seconds: 10, time: new Date('2024-03-03'), note: 'earlier' }, 'talk:2': original['talk:2'],
    });
  });

  test('the first write over a legacy row backs the file up once and keeps spots and lastDevice', async () => {
    const original = yaml.dump({
      'talk:1': { seconds: 40, mediaDuration: 100, time: '2024-03-04 05:06:07', spots: { tv: { playhead: 40 } }, lastDevice: 'tv' },
      'talk:2': { seconds: 5, mediaDuration: 50 },
    });
    writeFileSync(file, original);
    const memory = new YamlMediaProgressMemory({ basePath: dir });
    const existing = await memory.findProgress('talk:1', 'talks');
    await memory.saveProgress(new MediaProgress({ contentId: 'talk:1', playhead: 60, duration: existing.duration, lastPlayed: '2026-01-01 00:00:00' }), 'talks');

    expect(readFileSync(`${file}.pre-canonical.bak`, 'utf8')).toBe(original);
    const stored = yaml.load(readFileSync(file, 'utf8'));
    expect(stored['talk:1']).toMatchObject({ playhead: 60, duration: 100, spots: { tv: { playhead: 40 } }, lastDevice: 'tv' });
    expect(stored['talk:1'].seconds).toBeUndefined();
    expect(stored['talk:2']).toEqual({ seconds: 5, mediaDuration: 50 }); // untouched rows are not rewritten

    await memory.saveProgress(new MediaProgress({ contentId: 'talk:2', playhead: 7, duration: 50 }), 'talks');
    expect(readFileSync(`${file}.pre-canonical.bak`, 'utf8')).toBe(original); // one backup, the first
    const again = await new YamlMediaProgressMemory({ basePath: dir }).listProgress('talks');
    expect(again.map(p => [p.contentId, p.playhead, p.duration])).toEqual([['talk:1', 60, 100], ['talk:2', 7, 50]]);
  });

  test('a playback report preserves extensions while retiring the previous undo and old field names', async () => {
    writeFileSync(file, "'talk:1': {seconds: 10, studyVerse: 3, studyUndo: {token: t, before: null}, note: {on: 2026-01-01}}\n");
    const memory = new YamlMediaProgressMemory({ basePath: dir });
    await memory.saveProgress(progress('talk:1'), 'talks');
    const record = yaml.load(readFileSync(file, 'utf8'))['talk:1'];
    expect(record).toMatchObject({ playhead: 42, studyVerse: 3, note: { on: new Date('2026-01-01') } });
    expect(record).not.toHaveProperty('studyUndo');
    expect(record).not.toHaveProperty('seconds');
  });
});
