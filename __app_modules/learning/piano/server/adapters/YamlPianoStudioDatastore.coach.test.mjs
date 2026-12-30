// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { YamlPianoStudioDatastore } from './YamlPianoStudioDatastore.mjs';
const roots = [];
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));
it('writes the complete coaching summary while retaining legacy progress and refusing an unknown profile', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'piano-coach-summary-'));roots.push(root);
  const datastore = new YamlPianoStudioDatastore({ configService: {
    getUserProfile: (id) => id === 'learner4' ? { id } : null,
    getUserDir: (id) => path.join(root, id),
  } });
  const record = { learn: { revision: 'old' }, measures: { 0: { rh: { passes: 6 } } }, learnCoach: { revision: 1, achievements: { notes: true } } };
  expect(datastore.savePracticeAtomic('learner4', 'files-test', record)).toBe(true);
  expect(datastore.getPractice('learner4', 'files-test')).toEqual(record);
  expect(datastore.savePracticeAtomic('unknown', 'files-test', record)).toBe(false);
  expect(fs.existsSync(path.join(root, 'unknown'))).toBe(false);
});

describe('home desk reads', () => {
  it('lists a player practice records and the sheet-music library', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'piano-desk-'));
    const practice = path.join(root, 'users/kid/apps/piano/practice');
    const library = path.join(root, 'media/docs/sheet-music/christmas');
    fs.mkdirSync(practice, { recursive: true }); fs.mkdirSync(library, { recursive: true });
    fs.writeFileSync(path.join(practice, 'score-one.yml'), 'updatedAt: yes\n');
    fs.writeFileSync(path.join(library, 'piece.mxl'), 'x'); fs.writeFileSync(path.join(library, 'cover.jpg'), 'x');
    const store = new YamlPianoStudioDatastore({ configService: {
      getUserDir: (id) => path.join(root, 'users', id), getUserProfile: (id) => (id === 'kid' ? { id } : null),
      getHouseholdPath: (rel) => path.join(root, 'household', rel), getHouseholdAppConfig: () => ({}), getMediaDir: () => path.join(root, 'media'),
    } });
    expect(store.listPractice('kid').map((entry) => entry.scoreKey)).toEqual(['score-one']);
    expect(store.listPractice('nobody')).toEqual([]);
    const reads = vi.spyOn(fs, 'readFileSync');
    try {
      store.listPractice('kid')[0].record.updatedAt = 'caller mutation';
      expect(store.listPractice('kid')[0].record.updatedAt).toBe('yes');
      expect(reads.mock.calls.filter(([name]) => String(name).endsWith('score-one.yml'))).toHaveLength(0);
      fs.writeFileSync(path.join(practice, 'score-one.yml'), 'updatedAt: changed\n');
      expect(store.listPractice('kid')[0].record.updatedAt).toBe('changed');
    } finally { reads.mockRestore(); }
    fs.writeFileSync(path.join(practice, 'torn.yml'), 'a: [unclosed\n');
    expect(store.listPractice('kid').map((entry) => entry.scoreKey)).toEqual(['score-one']);
    // A damaged file will never read; one the disk refuses may read later.
    expect(store.listPractice('kid', { strict: true }).map((entry) => entry.scoreKey)).toEqual(['score-one']);
    const read = fs.readFileSync;
    const refuse = vi.spyOn(fs, 'readFileSync').mockImplementation((file, ...rest) => {
      if (String(file).endsWith('torn.yml')) throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
      return read(file, ...rest);
    });
    expect(() => store.listPractice('kid', { strict: true })).toThrow('EACCES');
    expect(store.listPractice('kid').map((entry) => entry.scoreKey)).toEqual(['score-one']);
    refuse.mockRestore();
    expect(store.listSheetMusicIds()).toEqual(['files:docs/sheet-music/christmas/piece.mxl']);
    // A score's poster is the same-name picture beside it, served like the score grid serves it.
    expect(store.sheetMusicCover('files:docs/sheet-music/christmas/piece.mxl')).toBeNull();
    fs.writeFileSync(path.join(library, 'piece.png'), 'x');
    expect(store.sheetMusicCover('files:docs/sheet-music/christmas/piece.mxl'))
      .toBe(`/api/v1/proxy/media/stream/${encodeURIComponent('docs/sheet-music/christmas/piece.png')}`);
    expect(store.sheetMusicCover('files:../outside.mxl')).toBeNull();
    fs.rmSync(root, { recursive: true, force: true });
  });
});
