// @vitest-environment node
// One YAML file holds the progress of many items. These tests pin two rules:
// a namespace that could not be read as a mapping is never rewritten (SD05.2),
// and rows written before the canonical field names still read as real
// progress (SD05.5).
import { describe, test, expect, afterEach, beforeEach } from 'vitest';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, chmodSync, readFileSync, readdirSync, statSync, existsSync } from 'fs';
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
});
