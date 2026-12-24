import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beforeEach, expect, it } from 'vitest';
import { YamlShowStore } from './YamlShowStore.mjs';

const logger = { warn() {} };
let directory, store;
beforeEach(() => { directory = mkdtempSync(path.join(tmpdir(), 'showrunner-')); store = new YamlShowStore({ directory: path.join(directory, 'showrunner'), logger }); });

it('is an empty list with no folder', () => {
  expect(store.listShows()).toEqual([]);
  expect(store.readState()).toBeNull();
  expect(store.readShow('winter')).toBeNull();
});

it('reads a show fresh each time, and survives one that is not YAML', () => {
  const shows = path.join(directory, 'showrunner', 'shows');
  mkdirSync(shows, { recursive: true });
  writeFileSync(path.join(shows, 'winter.yml'), 'title: Winter\n');
  writeFileSync(path.join(shows, 'torn.yml'), 'title: [\n  oops: }\n');
  writeFileSync(path.join(shows, 'not a name.yml'), 'title: x\n');
  expect(store.listShows()).toEqual(['torn', 'winter']);
  expect(store.readShow('winter')).toEqual({ raw: { title: 'Winter' } });
  writeFileSync(path.join(shows, 'winter.yml'), 'title: Changed\n');
  expect(store.readShow('winter')).toEqual({ raw: { title: 'Changed' } });
  expect(store.readShow('torn')).toEqual({ error: 'unreadable' });
  expect(store.readShow('../state')).toBeNull();
});

it('keeps the state', () => {
  store.writeState({ showId: 'winter', sceneId: null, done: {}, onNow: {}, revision: 3 });
  expect(store.readState()).toEqual({ showId: 'winter', sceneId: null, done: {}, onNow: {}, revision: 3 });
  writeFileSync(path.join(directory, 'showrunner', 'state.yml'), 'a: [');
  expect(store.readState()).toBeNull();
  expect(readFileSync(path.join(directory, 'showrunner', 'state.yml'), 'utf8')).toBe('a: [');
});
