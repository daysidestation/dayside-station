// @vitest-environment node
import { test, expect, afterEach } from 'vitest';
import { ListManagementService } from '../application/services/ListManagementService.mjs';
import { YamlListDatastore } from '../adapters/persistence/YamlListDatastore.mjs';
import { ReadalongAdapter } from '../adapters/providers/readalong/ReadalongAdapter.mjs';
import * as listConfigCodec from '../domain/utils/listConfigCodec.mjs';
import express from 'express';
import request from 'supertest';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { YamlMediaProgressMemory } from '../../../playback/server/adapters/persistence/YamlMediaProgressMemory.mjs';
import { MediaProgress } from '../progress.mjs';
import { createStudyRouter } from './study.mjs';

const key = 'readalong:scripture/nt/nirv/23146';
const selection = { uid: 'matthew', version: 'nirv' };
const path = '/watchlists/family/progress';
let dir;
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function fixture() {
  dir = mkdtempSync(join(tmpdir(), 'study-'));
  const memory = new YamlMediaProgressMemory({ basePath: dir });
  const lists = {
    studyLists: async () => [{ name: 'family', title: 'Family' }],
    studySchedule: async name => ({ eligible: name === 'family', namespace: 'family', items: [
      { uid: 'matthew', editions: [{ storageKey: key, version: 'nirv', readable: true }] },
    ] }),
  };
  const app = express();
  app.use(express.json(), createStudyRouter({ lists, memory, householdId: 'home' }));
  return { memory, api: request(app) };
}

test('read position survives playback, completion and undo only change this list', async () => {
  const { memory, api } = fixture();
  await api.get('/watchlists').expect(200, { lists: [{ name: 'family', title: 'Family' }] });
  await api.post(path).send({ ...selection, action: 'bookmark', verse: 7 }).expect(200);
  await memory.saveProgress(new MediaProgress({ contentId: key, duration: 100, playhead: 12 }), 'family');
  const { body } = await api.post(path).send({ ...selection, action: 'complete' }).expect(200);
  expect(await memory.findProgress(key, 'family')).toMatchObject({ percent: 100, studyVerse: 7 });
  expect(await memory.findProgress(key, 'personal')).toBeNull();
  const undo = { ...selection, action: 'undo', undoToken: body.undoToken };
  await api.post(path).send(undo).expect(200);
  expect(await memory.findProgress(key, 'family')).toMatchObject({ percent: 12, studyVerse: 7 });
  await api.post(path).send(undo).expect(409);
});

test('reject unknown targets, invalid bookmarks and undo after new playback', async () => {
  const { memory, api } = fixture();
  await api.get('/watchlists/unknown').expect(404);
  await api.post(path).send({ ...selection, version: 'unknown', action: 'complete' }).expect(404);
  await api.post(path).send({ ...selection, action: 'bookmark', verse: -1 }).expect(400);
  const { body } = await api.post(path).send({ ...selection, action: 'complete' }).expect(200);
  await memory.saveProgress(new MediaProgress({ contentId: key, duration: 100, playhead: 51 }), 'family');
  await api.post(path).send({ ...selection, action: 'undo', undoToken: body.undoToken }).expect(409);
  expect((await memory.findProgress(key, 'family')).percent).toBe(51);
});

test('a saved Admin edit and a reading update reach both projections without affecting another list', async () => {
  dir = mkdtempSync(join(tmpdir(), 'study-data-'));
  const folder = join(dir, 'content/lists/watchlists');
  mkdirSync(folder, { recursive: true });
  for (const name of ['personal', 'family']) {
    writeFileSync(join(folder, name + '.yml'), `title: ${name}
metadata:
  namespace: ${name}-history
  versions: { nt: [nirv] }
items:
  - {uid: matthew, title: Matthew 1, wait_until: '2026-12-28', skip_after: '2027-01-03', play: {contentId: 'scriptures:23146'}}
`);
  }
  const texts = join(dir, 'readalong/scripture');
  mkdirSync(join(texts, 'nt/nirv'), { recursive: true });
  writeFileSync(join(texts, 'manifest.yml'), 'resolver: scripture');
  writeFileSync(join(texts, 'nt/nirv/23146-test.yml'), 'verses: [{verse: 1, text: Example}]');
  const memory = new YamlMediaProgressMemory({ basePath: join(dir, 'progress') });
  const readalongAdapter = new ReadalongAdapter({
    dataPath: join(dir, 'readalong'), mediaPath: join(dir, 'media'), mediaProgressMemory: memory,
  });
  const lists = new ListManagementService({
    listStore: new YamlListDatastore({ dataDir: dir, listConfigCodec }),
    readalongAdapter, now: () => new Date('2027-01-01T12:00:00Z'), logger: {},
  });
  const app = express();
  app.use(express.json(), createStudyRouter({ lists, memory, householdId: 'home' }));
  const api = request(app);
  expect((await api.get('/watchlists').expect(200)).body.lists).toHaveLength(2);
  const { yaml, revision } = await lists.watchlistDocument('family', 'home');
  await lists.watchlistDocument('family', 'home', { yaml: yaml.replace('title: family', 'title: Shared'), revision }, true);
  const schedule = (await api.get('/watchlists/family').expect(200)).body;
  expect(schedule).toMatchObject({ title: 'Shared', queue: ['matthew'] });
  const edition = schedule.items[0].editions[0];
  expect(edition.storageKey).toBe(key);
  expect((await readalongAdapter.getItem(key)).content.data[0].text).toBe('Example');
  await api.post(path).send({ ...selection, action: 'complete' }).expect(200);
  expect((await lists.watchlistDocument('family', 'home')).schedule.progress.complete).toBe(1);
  expect((await api.get('/watchlists/family')).body.queue).toEqual([]);
  expect((await api.get('/watchlists/personal')).body.queue).toEqual(['matthew']);
});
