/**
 * Datastore tests, focused on the path guards.
 *
 * Media is addressed by (corpus, seq, language) slug and resolved server-side —
 * a caller never supplies a filename. These assert that the resolvers refuse
 * anything that isn't that shape, so nothing can traverse out of the media
 * tree or mint a directory under an unknown user.
 */
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { YamlLanguageStudyDatastore, padSeq } from "./YamlLanguageStudyDatastore.mjs";

const DATA = '/data';
const MEDIA = '/media';
const PROFILES = new Set(['kckern', 'parent-two']);

const configService = {
  getDataDir: () => DATA,
  getMediaDir: () => MEDIA,
  getUserProfile: (id) => (PROFILES.has(id) ? { username: id } : undefined),
  getUserDir: (id) => path.join(DATA, 'users', id),
};

const ds = new YamlLanguageStudyDatastore({ configService });

describe('padSeq', () => {
  it('pads to four digits, matching the source assets', () => {
    expect(padSeq(1)).toBe('0001');
    expect(padSeq(3325)).toBe('3325');
  });
});

describe('constructor', () => {
  it('refuses to build without a configService', () => {
    expect(() => new YamlLanguageStudyDatastore({})).toThrow(/configService/);
  });
});

describe('resolveAudioPath', () => {
  it('builds the expected slug path', () => {
    expect(ds.resolveAudioPath('glossika-korean', 1, 'KR'))
      .toBe(path.join(MEDIA, 'school/language/glossika-korean/0001-KR.mp3'));
  });

  it('upper-cases the language so casing cannot fork the filename', () => {
    expect(ds.resolveAudioPath('glossika-korean', 1, 'kr'))
      .toBe(ds.resolveAudioPath('glossika-korean', 1, 'KR'));
  });

  it('refuses a traversal attempt in any component', () => {
    expect(ds.resolveAudioPath('../../etc', 1, 'KR')).toBeNull();
    expect(ds.resolveAudioPath('glossika-korean', '../../etc/passwd', 'KR')).toBeNull();
    expect(ds.resolveAudioPath('glossika-korean', 1, '../../etc')).toBeNull();
  });

  it('refuses a non-numeric sequence and a malformed language', () => {
    expect(ds.resolveAudioPath('glossika-korean', 'abc', 'KR')).toBeNull();
    expect(ds.resolveAudioPath('glossika-korean', 1, 'K')).toBeNull();
    expect(ds.resolveAudioPath('glossika-korean', 1, 'TOOLONGLANG')).toBeNull();
  });
});

describe('resolveRecordingPath', () => {
  it('scopes a recording to its corpus and learner', () => {
    expect(ds.resolveRecordingPath('glossika-korean', 'kckern', 2, 'KR', 'webm'))
      .toBe(path.join(MEDIA, 'school/language/glossika-korean/recordings/kckern/0002-KR.webm'));
  });

  it('refuses an unknown learner, so a typo cannot mint a directory tree', () => {
    expect(ds.resolveRecordingPath('glossika-korean', 'ghost', 2, 'KR')).toBeNull();
  });

  it('refuses a bogus extension', () => {
    expect(ds.resolveRecordingPath('glossika-korean', 'kckern', 2, 'KR', '../sh')).toBeNull();
    expect(ds.resolveRecordingPath('glossika-korean', 'kckern', 2, 'KR', 'wayoverlong')).toBeNull();
  });
});

describe('per-user paths', () => {
  it('returns nothing for an unknown learner rather than a path', () => {
    // Every per-user read/write funnels through the same guard.
    expect(ds.readProgress('ghost', 'glossika-korean')).toBeNull();
    expect(ds.writeProgress('ghost', 'glossika-korean', {})).toBeNull();
    expect(ds.appendEvent('ghost', 'glossika-korean', { at: '2026-07-21T00:00:00Z' })).toBeNull();
    expect(ds.readAllEvents('ghost', 'glossika-korean')).toEqual([]);
    expect(ds.readEventDay('ghost', 'glossika-korean', '2026-07-21')).toEqual([]);
    expect(ds.listRecordingKeys('glossika-korean', 'ghost').size).toBe(0);
  });

  it('refuses a malformed corpus id even for a real learner', () => {
    expect(ds.readProgress('kckern', '../../escape')).toBeNull();
  });

  it('rejects a malformed day shard instead of reading an arbitrary file', () => {
    expect(ds.readEventDay('kckern', 'glossika-korean', '../../secrets')).toEqual([]);
    expect(ds.readEventDay('kckern', 'glossika-korean', 'nonsense')).toEqual([]);
  });
});

describe('appendEvent', () => {
  it('refuses an event with no usable timestamp rather than guessing a shard', () => {
    // The shard comes from the event's own `at`, never the clock, so a
    // backfilled event lands in the day it actually happened.
    expect(() => ds.appendEvent('kckern', 'glossika-korean', { at: 'not-a-date' }))
      .toThrow(/timestamp/i);
  });
});

describe('language history and progress', () => {
  const learner = 'student', course = 'sample', day = '2026-07-21';
  const event = { at: day + 'T11:00:00Z', seq: 2, rung: 'recording' };
  let root, folder, store;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'language-history-'));
    folder = path.join(root, learner, 'apps/school/language', course);
    fs.mkdirSync(path.join(folder, 'log'), { recursive: true });
    store = new YamlLanguageStudyDatastore({ configService: {
      getUserProfile: id => id === learner && { username: id },
      getUserDir: id => path.join(root, id),
      getMediaDir: () => root,
    } });
  });
  afterEach(() => { vi.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true }); });

  it('creates missing progress and attempt files for a new learner', () => {
    expect(store.readProgress(learner, course)).toBeNull();
    expect(store.readAllEvents(learner, course)).toEqual([]);
    store.writeProgress(learner, course, { day: 1 });
    store.appendEvent(learner, course, event);
    expect(store.readProgress(learner, course)).toEqual({ day: 1 });
    expect(store.readAllEvents(learner, course)).toEqual([event]);
  });
  it('keeps earlier attempts and extra progress fields in the original YAML files', () => {
    const first = { at: day + 'T09:00:00Z', seq: 1, extra: { source: 'earlier' } };
    const progress = { day: 9, dailyLimit: 7, day_sizes: { 1: 2 }, extra: { language: 'kr' } };
    fs.writeFileSync(path.join(folder, 'log', day + '.yaml'), JSON.stringify([first]));
    fs.writeFileSync(path.join(folder, 'progress.yaml'), JSON.stringify(progress));
    expect(store.readAllEvents(learner, course)).toEqual([first]);
    store.appendEvent(learner, course, event);
    store.writeProgress(learner, course, { day: 10, daily_limit: 7 });
    expect(store.readEventDay(learner, course, day)).toEqual([first, event]);
    expect(store.readAllEvents(learner, course)).toEqual([first, event]);
    expect(store.readProgress(learner, course)).toEqual({ day: 10, daily_limit: 7, extra: progress.extra });
    expect(fs.readdirSync(path.join(folder, 'log'))).toEqual([day + '.yaml']);
    expect(fs.existsSync(path.join(folder, 'progress.yml'))).toBe(false);
  });
  it('refuses damaged attempt logs and progress without replacing either file', () => {
    const log = path.join(folder, 'log', day + '.yml');
    const progress = path.join(folder, 'progress.yml');
    for (const source of ['old: [broken', '', 'null', 'false', '2026-07-21']) {
      fs.writeFileSync(log, source);
      fs.writeFileSync(progress, source);
      expect(() => store.appendEvent(learner, course, event)).toThrow();
      expect(() => store.writeProgress(learner, course, { day: 1 })).toThrow();
      // Both reads feed the service's automatic progress repair.
      expect(() => store.readAllEvents(learner, course)).toThrow();
      expect(() => store.readProgress(learner, course)).toThrow();
      expect(fs.readFileSync(log, 'utf8')).toBe(source);
      expect(fs.readFileSync(progress, 'utf8')).toBe(source);
    }
    fs.writeFileSync(log, 'day: 1');
    fs.writeFileSync(progress, '- old');
    expect(() => store.appendEvent(learner, course, event)).toThrow();
    expect(() => store.writeProgress(learner, course, { day: 1 })).toThrow();
    expect(fs.readFileSync(log, 'utf8')).toBe('day: 1');
    expect(fs.readFileSync(progress, 'utf8')).toBe('- old');
  });
  it('blocks automatic repair without disclosing lesson text or retaining parser diagnostics', () => {
    const log = path.join(folder, 'log', day + '.yml');
    const progress = path.join(folder, 'progress.yml');
    const bytes = 'private-fixture: [';
    fs.writeFileSync(log, bytes);
    fs.writeFileSync(progress, bytes);
    for (const attempt of [
      () => store.readProgress(learner, course),
      () => store.readAllEvents(learner, course),
      () => store.writeProgress(learner, course, { day: 2 }),
      () => store.appendEvent(learner, course, event),
    ]) {
      expect(attempt).toThrow(expect.objectContaining({
        code: 'YAML_MALFORMED', message: expect.not.stringContaining('private-fixture'),
      }));
      try { attempt(); } catch (error) { expect(error.cause).toBeUndefined(); }
    }
    expect(fs.readFileSync(log, 'utf8')).toBe(bytes);
    expect(fs.readFileSync(progress, 'utf8')).toBe(bytes);
  });
  it('does not treat an unavailable progress link as a new learner', () => {
    fs.symlinkSync('missing.yml', path.join(folder, 'progress.yml'));
    expect(() => store.readProgress(learner, course)).toThrow(expect.objectContaining({ code: 'YAML_DANGLING_LINK' }));
  });
  it('refuses unreadable files and leaves progress intact on an invalid replacement', () => {
    const log = path.join(folder, 'log', day + '.yml');
    const progress = path.join(folder, 'progress.yml');
    fs.writeFileSync(log, '[]');
    fs.writeFileSync(progress, 'day: 2');
    const read = fs.readFileSync;
    const denied = vi.spyOn(fs, 'readFileSync').mockImplementation((file, ...args) => {
      if (file === log || file === progress) throw Object.assign(new Error('read failed'), { code: 'EIO' });
      return read(file, ...args);
    });
    expect(() => store.appendEvent(learner, course, event)).toThrow();
    expect(() => store.writeProgress(learner, course, { day: 1 })).toThrow();
    denied.mockRestore();
    expect(() => store.writeProgress(learner, course, [])).toThrow();
    expect(read(log, 'utf8')).toBe('[]');
    expect(read(progress, 'utf8')).toBe('day: 2');
  });
  it.each(['webm', 'wav'])('retains private recording permissions during a replacement in %s format', format => {
    const target = store.writeRecording(course, learner, 2, 'KR', Buffer.from('prior'), 'webm');
    fs.chmodSync(target, 0o600);
    const installed = store.writeRecording(course, learner, 2, 'KR', Buffer.from('new'), format);
    expect(fs.statSync(installed).mode & 0o777).toBe(0o600);
    expect(fs.readFileSync(installed, 'utf8')).toBe('new');
    expect(fs.readdirSync(path.dirname(target))).toEqual([path.basename(installed)]);
  });
  it('refuses progress and attempts with a dangling link at the destination', () => {
    const log = path.join(folder, 'log', day + '.yml');
    const progress = path.join(folder, 'progress.yaml');
    fs.symlinkSync('absent.yml', log);
    fs.symlinkSync('absent.yml', progress);
    expect(() => store.appendEvent(learner, course, event)).toThrow();
    expect(() => store.writeProgress(learner, course, { day: 1 })).toThrow();
    expect(fs.readlinkSync(log)).toBe('absent.yml');
    expect(fs.readlinkSync(progress)).toBe('absent.yml');
    expect(fs.existsSync(path.join(folder, 'progress.yml'))).toBe(false);
  });
  it('keeps the prior recording if the replacement cannot be installed', () => {
    const target = store.writeRecording(course, learner, 2, 'KR', Buffer.from('prior'));
    const rename = fs.renameSync;
    vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (to === target) throw Object.assign(new Error('rename failed'), { code: 'EIO' });
      return rename(from, to);
    });
    expect(() => store.writeRecording(course, learner, 2, 'KR', Buffer.from('new'))).toThrow(/rename failed/);
    expect(fs.readFileSync(target, 'utf8')).toBe('prior');
    expect(fs.readdirSync(path.dirname(target))).toEqual([path.basename(target)]);
  });
});

describe('writeRecording', () => {
  it('replaces a recording of the same sentence stored in another format', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lang-rec-'));
    const store = new YamlLanguageStudyDatastore({
      configService: { ...configService, getMediaDir: () => root },
    });
    const webm = store.writeRecording('glossika-korean', 'kckern', 7, 'KR', Buffer.from('old'), 'webm');
    const wav = store.writeRecording('glossika-korean', 'kckern', 7, 'KR', Buffer.from('new'), 'wav');
    // The reader tries webm before wav, so a surviving .webm would be served
    // instead of the take the learner just kept.
    expect(fs.existsSync(webm)).toBe(false);
    expect(fs.readFileSync(wav, 'utf8')).toBe('new');
    expect([...store.listRecordingKeys('glossika-korean', 'kckern')]).toEqual(['7-KR']);
  });

  it('leaves other sentences alone', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lang-rec-'));
    const store = new YamlLanguageStudyDatastore({
      configService: { ...configService, getMediaDir: () => root },
    });
    const other = store.writeRecording('glossika-korean', 'kckern', 8, 'KR', Buffer.from('x'), 'webm');
    store.writeRecording('glossika-korean', 'kckern', 7, 'KR', Buffer.from('y'), 'wav');
    expect(fs.existsSync(other)).toBe(true);
  });

  // A format the reader never tries would be written and never served — and
  // writing it would delete the good recording as a "sibling".
  it('refuses a format the reader does not serve, and the kept recording survives', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lang-rec-'));
    const store = new YamlLanguageStudyDatastore({
      configService: { ...configService, getMediaDir: () => root },
    });
    const webm = store.writeRecording('glossika-korean', 'kckern', 7, 'KR', Buffer.from('good'), 'webm');
    expect(store.resolveRecordingPath('glossika-korean', 'kckern', 7, 'KR', 'aac')).toBeNull();
    expect(store.writeRecording('glossika-korean', 'kckern', 7, 'KR', Buffer.from('bad'), 'aac')).toBeNull();
    expect(fs.readFileSync(webm, 'utf8')).toBe('good');
  });

  it('accepts a served format in any case', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lang-rec-'));
    const store = new YamlLanguageStudyDatastore({
      configService: { ...configService, getMediaDir: () => root },
    });
    expect(store.resolveRecordingPath('glossika-korean', 'kckern', 7, 'KR', 'WAV')).toMatch(/0007-KR\.wav$/);
  });
});
