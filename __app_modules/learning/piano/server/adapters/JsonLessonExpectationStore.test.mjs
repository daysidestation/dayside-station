import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
vi.mock('#system/utils/FileIO.mjs', async (importOriginal) => {
  const orig = await importOriginal();
  return { ...orig, listFiles: vi.fn(orig.listFiles) };
});
import { listFiles } from '#system/utils/FileIO.mjs';
import { JsonLessonExpectationStore, lessonExpectationDirFor } from './JsonLessonExpectationStore.mjs';
import { BuildLessonExpectations } from '../application/BuildLessonExpectations.mjs';

const logger = () => { const calls = []; return { calls, warn: (e, d) => calls.push([e, d]), info() {}, debug() {} }; };
const rec = (plexId, extra = {}) => ({ plexId, source: 'ai', targetNpm: 13, level: 2, ...extra });

describe('JsonLessonExpectationStore', () => {
  let dir;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lexp-')); });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('keeps legacy show and lesson metadata while updating a batch by bare key', () => {
    const store = new JsonLessonExpectationStore({ dir, logger: logger() });
    const file = path.join(dir, 'show.json');
    const original = { show: { key: 'plex:show', title: 'Original', extra: 4 }, marker: 1,
      lessons: { a: rec('a', { extra: 'keep' }), b: rec('b') } };
    fs.writeFileSync(file, JSON.stringify(original), { mode: 0o600 });
    store.writeLessons({ key: 'plex:show' }, [rec('plex:a', { targetNpm: 17 }), rec('c')]);
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    expect(saved).toMatchObject({ schemaVersion: 1, marker: 1, show: { key: 'show', title: 'Original', extra: 4 },
      lessons: { a: { targetNpm: 17, extra: 'keep' }, b: original.lessons.b, c: { plexId: 'c' } } });
    expect(store.get('plex:a').targetNpm).toBe(17);
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  });

  it('leaves malformed, incompatible and wrong-show files intact on batch writes', () => {
    const store = new JsonLessonExpectationStore({ dir, logger: logger() });
    const file = path.join(dir, 'show.json');
    for (const source of ['{', '', 'null', '[]', '{}', '{"lessons":[]}', '{"schemaVersion":5,"lessons":{}}',
      '{"show":{"key":"other"},"lessons":{}}', '{"lessons":{"a":false}}']) {
      fs.writeFileSync(file, source);
      expect(() => store.writeLessons({ key: 'show' }, [rec('abc'), rec('a')]), source).toThrow();
      expect(fs.readFileSync(file, 'utf8')).toBe(source);
    }
  });

  it('cannot report a keyed write to a lessons array as saved', () => {
    const store = new JsonLessonExpectationStore({ dir, logger: logger() });
    const file = path.join(dir, 'show.json');
    fs.writeFileSync(file, '{"lessons":[]}');
    expect(() => store.writeLesson({ key: 'show' }, rec('abc'))).toThrow();
    expect(store.get('abc')).toBeNull();
    expect(fs.readFileSync(file, 'utf8')).toBe('{"lessons":[]}');
  });

  it('reports a failed show to the builder while continuing with a healthy show', async () => {
    const file = path.join(dir, 'bad.json');
    fs.writeFileSync(file, '{"lessons":[]}');
    const store = new JsonLessonExpectationStore({ dir, logger: logger() });
    const job = new BuildLessonExpectations({
      store, logger: logger(),
      lessonSource: { listLessons: async () => [{ showKey: 'bad', plexId: 'a' }, { showKey: 'good', plexId: 'b' }] },
    });
    expect(await job.execute()).toMatchObject({ computed: 1, failed: 1 });
    expect(store.get('b')).toMatchObject({ source: 'default' });
    expect(fs.readFileSync(file, 'utf8')).toBe('{"lessons":[]}');
  });

  it('does not initialize a new show over an unavailable link', () => {
    const file = path.join(dir, 'show.json');
    fs.symlinkSync('missing.json', file);
    const store = new JsonLessonExpectationStore({ dir, logger: logger() });
    expect(() => store.writeLesson({ key: 'show' }, rec('abc'))).toThrow();
    expect(fs.readlinkSync(file)).toBe('missing.json');
  });

  it('keeps the measured seed separate and stores every accepted lesson id as an own key', () => {
    const store = new JsonLessonExpectationStore({ dir, logger: logger() });
    expect(() => store.writeLesson({ key: '_measured' }, rec('abc'))).toThrow();
    expect(fs.existsSync(path.join(dir, '_measured.json'))).toBe(false);
    store.writeLesson({ key: 'show' }, rec('__proto__'));
    expect(store.get('__proto__')).toMatchObject({ targetNpm: 13 });
  });

  it('a missing dir resolves to null', () => {
    const s = new JsonLessonExpectationStore({ dir: path.join(dir, 'nope'), logger: logger() });
    expect(s.get('plex:1')).toBeNull();
    expect(s.readMeasuredSeed()).toEqual([]);
  });

  it('write-then-get round-trips; finds lessons across two show files by bare or prefixed id', () => {
    const s = new JsonLessonExpectationStore({ dir, logger: logger() });
    s.writeLesson({ key: '10', title: 'Show A' }, rec('101'));
    s.writeLesson({ key: '20', title: 'Show B' }, rec('plex:201', { targetNpm: 5, level: 1 }));
    expect(s.get('plex:101')).toMatchObject({ plexId: '101', targetNpm: 13, showKey: '10' });
    expect(s.get('201')).toMatchObject({ plexId: '201', targetNpm: 5, showKey: '20' });
    expect(s.readShow('10').lessons['101'].source).toBe('ai');
    expect(s.all()).toHaveLength(2);
  });

  it('skips a corrupt file with one warning while the others still resolve', () => {
    const lg = logger();
    const s = new JsonLessonExpectationStore({ dir, logger: lg });
    s.writeLesson({ key: '10', title: 'A' }, rec('101'));
    fs.writeFileSync(path.join(dir, '30.json'), '{ not json');
    expect(s.get('101')).toMatchObject({ plexId: '101' });
    expect(s.get('999')).toBeNull();
    expect(lg.calls.filter(([e]) => e === 'piano.lesson-expectation.unreadable')).toHaveLength(1);
  });

  it('writeLessons writes a show\'s records in one write', () => {
    const s = new JsonLessonExpectationStore({ dir, logger: logger() });
    s.writeLessons({ key: '10', title: 'A' }, [rec('101'), rec('102'), rec('103', { source: 'default', targetNpm: 0 })]);
    expect(s.all()).toHaveLength(3);
    expect(s.get('103').targetNpm).toBe(0);
  });

  it('reads the measured seed', () => {
    fs.writeFileSync(path.join(dir, '_measured.json'), JSON.stringify([{ show: 'S', season: 1, episode: 2, n: 2, minNpm: 9 }]));
    const s = new JsonLessonExpectationStore({ dir, logger: logger() });
    expect(s.readMeasuredSeed()).toHaveLength(1);
    expect(s.get('x')).toBeNull();
  });

  it('dir helper', () => {
    expect(lessonExpectationDirFor('/d')).toBe(path.join('/d', 'content', 'piano', 'lesson-expectations'));
  });

  describe('refresh window', () => {
    it('100 get() calls inside one window list the directory once', () => {
      let t = 1000;
      const s = new JsonLessonExpectationStore({ dir, logger: logger(), refreshMs: 5000, now: () => t });
      s.writeLesson({ key: '10', title: 'A' }, rec('101'));
      listFiles.mockClear();
      for (let i = 0; i < 100; i += 1) { t += 10; expect(s.get('101')).not.toBeNull(); }
      expect(listFiles).toHaveBeenCalledTimes(1);
    });

    it('an outside edit is seen once the window has passed, not before', () => {
      let t = 1000;
      const s = new JsonLessonExpectationStore({ dir, logger: logger(), refreshMs: 5000, now: () => t });
      s.writeLesson({ key: '10', title: 'A' }, rec('101'));
      expect(s.get('101').targetNpm).toBe(13);
      const file = path.join(dir, '10.json');
      const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
      doc.lessons['101'].targetNpm = 7;
      fs.writeFileSync(file, JSON.stringify(doc));
      fs.utimesSync(file, new Date(), new Date(Date.now() + 5000));
      t += 1000;
      expect(s.get('101').targetNpm).toBe(13);
      t += 5000;
      expect(s.get('101').targetNpm).toBe(7);
    });

    it('the store sees its own writes immediately, inside the window', () => {
      let t = 1000;
      const s = new JsonLessonExpectationStore({ dir, logger: logger(), refreshMs: 5000, now: () => t });
      expect(s.get('301')).toBeNull();
      t += 10;
      s.writeLessons({ key: '30', title: 'C' }, [rec('301')]);
      expect(s.get('301')).toMatchObject({ plexId: '301', showKey: '30' });
    });
  });
});
