import { beforeEach, describe, expect, it, vi } from 'vitest';
import ArchiveService, { configureArchiveService } from './ArchiveService.mjs';

const OLD = '2020-03-04';
const RECENT = new Date().toISOString().slice(0, 10);
const row = (id, date, extra = {}) => ({ ...(id ? { id } : {}), date, ...extra });

let files;
let unreadable;
let refused;
const services = {
  songs: { enabled: true, dataFormat: 'array' },
  watch: { enabled: true, dataFormat: 'dateKeyed' },
};

beforeEach(() => {
  files = new Map();
  unreadable = new Set();
  refused = new Set();
  const read = (_user, path) => structuredClone(files.get(path) ?? null);
  configureArchiveService({
    loadArchiveConfig: () => ({ defaults: { retentionDays: 90 }, services }),
    userLoadFile: (user, path) => (unreadable.has(path) ? null : read(user, path)),
    userLoadStrict: (user, path) => {
      if (unreadable.has(path)) throw new Error('unreadable: ' + path);
      return read(user, path);
    },
    userSaveFile: (_user, path, data) => {
      if (refused.has(path)) return false;
      files.set(path, structuredClone(data));
      return true;
    },
    logger: { info: vi.fn(), warn: vi.fn(), debug: vi.fn() },
  });
});

const hot = { songs: [row('new', RECENT), row('old', OLD)], watch: { [RECENT]: { steps: 1 }, [OLD]: { steps: 2 } } };

describe.each(['songs', 'watch'])('rotation of %s', (service) => {
  const archive = `archives/${service}/2020`;

  it('moves old rows into the year they belong to', () => {
    files.set(service, hot[service]);
    expect(ArchiveService.rotateToArchive('kim', service)).toMatchObject({ rotated: 1, kept: 1, yearsUpdated: [2020] });
    expect(JSON.stringify(files.get(service))).not.toContain(service === 'songs' ? 'old' : OLD);
    expect(files.get(archive)).toHaveProperty([OLD]);
  });

  it('keeps every row in the recent file when the archive is not saved', () => {
    files.set(service, hot[service]);
    refused.add(archive);
    expect(() => ArchiveService.rotateToArchive('kim', service)).toThrow('Could not save');
    expect(files.get(service)).toEqual(hot[service]);
  });

  it('does not write over an archive it cannot read', () => {
    const before = { '2020-01-01': service === 'songs' ? [row('older', '2020-01-01')] : { steps: 9 } };
    files.set(service, hot[service]);
    files.set(archive, before);
    unreadable.add(archive);
    expect(() => ArchiveService.rotateToArchive('kim', service)).toThrow('unreadable');
    expect(files.get(archive)).toEqual(before);
    expect(files.get(service)).toEqual(hot[service]);
  });

  it('reports a recent file it cannot read instead of calling it empty', () => {
    files.set(service, hot[service]);
    unreadable.add(service);
    expect(() => ArchiveService.rotateToArchive('kim', service)).toThrow('unreadable');
  });

  it('finishes on a second run when only the trimmed file was not saved', () => {
    files.set(service, hot[service]);
    refused.add(service);
    expect(() => ArchiveService.rotateToArchive('kim', service)).toThrow('Could not save');
    refused.clear();
    ArchiveService.rotateToArchive('kim', service);
    const day = files.get(archive)[OLD];
    expect(service === 'songs' ? day : [day]).toHaveLength(1);
  });
});

it('keeps two old rows that have no ID', () => {
  files.set('songs', [row(null, OLD, { title: 'One' }), row(null, OLD, { title: 'Two' })]);
  ArchiveService.rotateToArchive('kim', 'songs');
  expect(files.get('archives/songs/2020')[OLD].map(({ title }) => title)).toEqual(['One', 'Two']);
});
