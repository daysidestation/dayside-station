import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { JSDOM } from 'jsdom';
import request from 'supertest';
import { parse, stringify } from 'yaml';
import { createConfigService } from '../../../__backend/src/0_system/config/index.mjs';
import { createSecretsProvider } from '../../../__backend/src/1_adapters/secrets/createSecretsProvider.mjs';
import { FileAdapter } from '../../../__backend/src/1_adapters/content/media/files/FileAdapter.mjs';
import { DataService } from '../../../__backend/src/1_adapters/persistence/files/DataService.mjs';
import { createPianoRouter } from '../../../__app_modules/learning/piano/server/api/piano.mjs';
import { DataServicePianoGameRepository } from '../../../__app_modules/learning/piano/server/adapters/game-platform/DataServicePianoGameRepository.mjs';
import { PianoConfigProjection } from '../../../__app_modules/learning/piano/server/adapters/PianoConfigProjection.mjs';
import { YamlComposerSongStore } from '../../../__app_modules/learning/piano/server/adapters/persistence/yaml/YamlComposerSongStore.mjs';
import { YamlExerciseBank } from '../../../__app_modules/learning/piano/server/adapters/YamlExerciseBank.mjs';
import { YamlPianoAttemptStore } from '../../../__app_modules/learning/piano/server/adapters/persistence/YamlPianoAttemptStore.mjs';
import { YamlPianoLearningStore } from '../../../__app_modules/learning/piano/server/adapters/persistence/YamlPianoLearningStore.mjs';
import { YamlPianoStudioDatastore } from '../../../__app_modules/learning/piano/server/adapters/YamlPianoStudioDatastore.mjs';
import { FilesCourseLibrary } from '../../../__app_modules/learning/piano/server/adapters/FilesCourseLibrary.mjs';
import { YamlUserVideoProgressStore } from '../../../__app_modules/learning/piano/server/adapters/YamlUserVideoProgressStore.mjs';
import { createListRouter } from '../../../__capabilities/content-catalog/server/api/list.mjs';
import { ContentSourceRegistry } from '../../../__capabilities/content-catalog/server/adapters/ContentSourceRegistry.mjs';
import { RegistryContentCatalogGateway } from '../../../__capabilities/content-catalog/server/adapters/RegistryContentCatalogGateway.mjs';
import { ContentIdResolver } from '../../../__capabilities/content-catalog/server/application/ContentIdResolver.mjs';
import { ListBrowseService } from '../../../__capabilities/content-catalog/server/application/services/ListBrowseService.mjs';
import { createPlaybackProgressOperations, createPlaybackQueueRouter } from '../../../__capabilities/playback/server/composition/content-api.mjs';
import { toMusicTracks } from '../../../__app_modules/learning/piano/browser/PianoKiosk/modes/Music/musicTracks.js';
import { buildWatchLogPayload } from '../../../__app_modules/learning/piano/browser/PianoKiosk/modes/Videos/watchLog.js';
import { listPath, queuePath, idSegment } from '../../../__app_modules/learning/piano/browser/PianoKiosk/contentPaths.js';
import { PianoContainer } from '../../../__app_modules/learning/piano/server/application/PianoContainer.mjs';
import { PianoLearningService } from '../../../__app_modules/learning/piano/server/application/PianoLearningService.mjs';
import { createLearnSegmentsReader } from '../../../__app_modules/learning/piano/server/composition/learnSegments.mjs';
import { createPianoPieceLog } from '../../../__app_modules/learning/piano/server/composition/pieceLog.mjs';
import { validateAssessment } from '../../../__app_modules/learning/piano/portable/music/assessmentRecord.mjs';
import { parseMusicXml } from '../../../__capabilities/music-notation/browser/parseMusicXml.js';
import { TIME_ZONE, TODAY, renderDemoHousehold, snapshotTree } from '../../_lib/demoHousehold.mjs';
import { withPianoRouterServices } from '../../_lib/pianoRouterDeps.mjs';
import { NOTE, PLAYERS, seedPiano } from '../../../tools/config/demo/piano.mjs';
import { CLIP_COUNT, COURSES } from '../../../tools/config/demo/pianoClips.mjs';
import { PIECES, TUNES } from '../../../tools/config/demo/pianoMusic.mjs';

// Several tests here draw and play every piece, which takes a busy machine over 20 s.
vi.setConfig({ testTimeout: 90_000 });

// The app's score reader runs in a browser; its XML parser is all it needs from one.
globalThis.DOMParser = new JSDOM().window.DOMParser;

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;

const logger = { info() {}, warn() {}, error() {}, debug() {}, sampled() {}, child() { return this; } };
let clean;
let copies = 0;
/** A household of its own: rendering is slow, so one is rendered and copied. `from` copies one that is seeded already. */
function render(from = clean) {
  const work = path.join(clean.work, `copy-${copies += 1}`);
  const dataDir = path.join(work, 'data');
  fs.cpSync(from.dataDir, dataDir, { recursive: true, preserveTimestamps: true });
  return {
    work, dataDir, mediaDir: path.join(work, 'media'), users: clean.users,
    config: () => createConfigService(dataDir, { secretsProviderFactory: createSecretsProvider }),
  };
}
/** What this seeder writes; other parts of the template are somebody else's. */
const written = ({ dataDir }) => ['users', 'content/music', 'household/piano'].map((folder) => snapshotTree(path.join(dataDir, folder)));
const seed = ({ dataDir, mediaDir, users }, over = {}) => seedPiano({ dataDir, mediaDir, users, today: TODAY, seed: 'demo', timeZone: TIME_ZONE, ...over });

/** The piano, list and queue APIs over the real stores and files, as the composition root wires them on an install with no Plex and no devices. */
async function pianoApi({ dataDir, mediaDir, config: loadConfig }) {
  const config = await loadConfig();
  const configService = new Proxy(config, { get: (target, key) => {
    if (key === 'getMediaDir') return () => mediaDir;
    const value = target[key];
    return typeof value === 'function' ? value.bind(target) : value;
  } });
  const studioDatastore = new YamlPianoStudioDatastore({ configService, logger });
  const configProjection = new PianoConfigProjection({ configService });
  const usersDir = path.join(dataDir, 'users');
  const exerciseBank = new YamlExerciseBank({ contentDir: path.join(dataDir, 'content') });
  const pianoAttemptStore = new YamlPianoAttemptStore({ usersDir });
  const files = new FileAdapter({ mediaBasePath: mediaDir });
  const registry = new ContentSourceRegistry();
  registry.register(files);
  const contentCatalog = new RegistryContentCatalogGateway({ registry });
  const contentIdResolver = new ContentIdResolver(contentCatalog);
  const userVideoProgressStore = new YamlUserVideoProgressStore({ configService, logger });
  const pianoContainer = new PianoContainer({
    localCourses: new FilesCourseLibrary({ files }), userVideoProgressStore,
    studioDatastore, configProjection, composerSongStore: new YamlComposerSongStore({ configService, logger }),
    pieceLog: createPianoPieceLog({ configService }), timezone: TIME_ZONE, logger,
    learnSegments: createLearnSegmentsReader({ datastore: studioDatastore, logger }),
  });
  const app = express();
  app.use((req, _res, next) => { req.roles = ['kiosk']; next(); });
  app.use('/api/v1/list', createListRouter({ listBrowse: new ListBrowseService({ contentCatalog, contentIdResolver }), logger }));
  app.use('/api/v1/queue', createPlaybackQueueRouter({
    contentIdResolver, contentCatalog, mediaProgressMemory: null, surroundStore: null, surroundEnforceOrder: false,
    dataPath: path.join(dataDir, '..', 'queue'), configService: null, logger,
  }));
  app.use('/api/v1/piano', createPianoRouter({
    ...withPianoRouterServices({ pianoContainer, pianoAttemptStore, exerciseBank, configService, logger }),
    displayConfig: (id) => configProjection.display(id),
    pianoLearningService: new PianoLearningService({
      exerciseBank, attemptStore: pianoAttemptStore, studioDatastore, logger,
      learningStore: new YamlPianoLearningStore({ usersDir, assignmentsDir: path.join(dataDir, 'household/piano/program-assignments') }),
    }),
  }));
  const fetchPath = async (url) => {
    const response = await request(app).get(`/${url}`);
    expect(response.status, url).toBe(200);
    return response.body;
  };
  const get = (url) => fetchPath(`api/v1/piano${url}`);
  const { recordPlaybackProgress } = createPlaybackProgressOperations({ contentCatalog, eventBus: { broadcast() {}, publish() {} }, userVideoProgressStore, logger });
  return { get, fetchPath, recordPlaybackProgress, configService, pianoAttemptStore };
}

let home;
let api;
let counts;
let asSeeded;
let asSeededHome;
beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-23T02:00:00Z') });
  clean = renderDemoHousehold();
  home = render();
  counts = await seed(home);
  asSeeded = written(home);
  asSeededHome = render(home);
  api = await pianoApi(home);
}, 600000);
afterAll(() => {
  vi.useRealTimers();
  clean?.dispose();
});

describe('the demo piano', () => {
  it('serves its settings, and lists every score from the two shelves', async () => {
    const { parsed } = await api.get('/display-config');
    const files = new FileAdapter({ mediaBasePath: home.mediaDir });
    const shelves = await Promise.all(parsed.sheetmusic.collections.map(({ ref }) => files.getList(ref)));
    const listed = shelves.flat().map((item) => item.id).sort();
    expect(listed).toEqual(PIECES.map(({ folder, slug }) => `files:docs/sheet-music/${folder}/${slug}.musicxml`).sort());
  });

  it('has six pieces on each shelf', () => {
    for (const folder of ['first-pieces', 'recital-pieces']) expect(PIECES.filter((piece) => piece.folder === folder), folder).toHaveLength(6);
  });

  it('engraves scores the app can read, with both hands and every bar', () => {
    for (const piece of PIECES) {
      const score = parseMusicXml(fs.readFileSync(path.join(home.mediaDir, 'docs/sheet-music', piece.folder, `${piece.slug}.musicxml`), 'utf8'));
      expect(score.title).toBe(piece.title);
      expect(score.tempo).toBe(piece.bpm);
      expect(score.parts[0].staves).toBe(2);
      expect(score.parts[0].measures).toHaveLength(piece.bars);
      expect(new Set(score.parts[0].notes.map((note) => note.staff))).toEqual(new Set([1, 2]));
      // Both hands fill every bar, and the passages Learn teaches cover the piece.
      for (const hand of [piece.rh, piece.lh]) expect(Math.max(...hand.map((note) => note.beat + note.beats))).toBe(piece.bars * piece.beats);
      expect(piece.passages.flatMap(({ from, to }) => Array.from({ length: to - from + 1 }, (_, index) => from + index)))
        .toEqual(Array.from({ length: piece.bars }, (_, index) => index + 1));
    }
  });

  it('puts a half-learned piece with a clear next lesson on the home desk', async () => {
    const { players } = await api.get('/activity/desk');
    const card = players.find((player) => player.userId === PLAYERS.main).piece;
    const [first, second, third, fourth] = card.passages;
    expect([first.state, second.state]).toEqual(['silver', 'silver']);
    expect(third.steps.done).toBeGreaterThan(0);
    expect(third.steps.done).toBeLessThan(third.steps.total);
    expect(fourth.steps.done).toBe(0);
    expect(card.next).toMatchObject({ passageId: 'passage-3', label: expect.any(String) });
    expect(card.next.review).toBeUndefined();
    // The parent writes tunes but takes no lessons.
    for (const userId of Object.values(PLAYERS).filter((id) => id !== PLAYERS.parent)) expect(players.find((player) => player.userId === userId).piece, userId).toBeTruthy();
  });

  it('shows pieces at different stages, one of them finished', async () => {
    const { pieces } = await api.get(`/activity/desk/${PLAYERS.main}`);
    expect(pieces).toHaveLength(4);
    expect(pieces.some((piece) => piece.gold === piece.total)).toBe(true);
    expect(pieces.some((piece) => piece.pieceSilver && piece.gold === 0)).toBe(true);
  });

  it('fills Exercises: a library, two programs under way and a next step', async () => {
    const catalog = await api.get('/bank/catalog');
    expect(catalog.seeds.length).toBe(8);
    const learning = await api.get(`/users/${PLAYERS.main}/learning`);
    expect(Object.fromEntries(learning.programs.map((row) => [row.id, `${row.passed_steps}/${row.total_steps}`])))
      .toEqual({ 'hanon-virtuoso-pianist': '4/6', 'scale-drill-3x3': '2/3' });
    expect(learning.next_up.step.title).toBe('Hanon Exercise No. 5');
  });

  it('keeps four weeks of valid practice records, with some from today', () => {
    const attempts = api.pianoAttemptStore.list(PLAYERS.main, { limit: 5000 });
    const days = attempts.map((attempt) => attempt.created_at.slice(0, 10)).sort();
    expect(attempts.length).toBeGreaterThan(100);
    expect(days[0]).toBe('2026-11-24');
    expect(days.at(-1)).toBe('2026-12-22');
    for (const attempt of attempts) expect(validateAssessment(attempt)).toEqual({ valid: true, errors: [] });
  });

  it('has recordings, tunes and finished board games with a ladder', async () => {
    const { takes } = await api.get(`/users/${PLAYERS.main}/studio`);
    expect(takes).toHaveLength(7);
    expect(takes.every((take) => take.eventCount > 20 && take.durationMs > 5000)).toBe(true);
    // Whoever writes tunes also has something of their own to listen to in the Studio.
    expect((await api.get(`/users/${PLAYERS.parent}/studio`)).takes.map((take) => take.title)).toContain('Washing Line Waltz');
    expect((await api.get(`/users/${PLAYERS.parent}/compositions`)).compositions).toHaveLength(2);
    for (const tune of TUNES) {
      const listing = await api.get(`/users/${PLAYERS[tune.who]}/compositions`);
      expect(JSON.stringify(listing)).toContain(tune.title);
    }
    const games = new DataServicePianoGameRepository({ configService: api.configService, dataService: new DataService({ configService: api.configService, logger }) });
    for (const game of ['checkers', 'connect-four']) {
      const { games: played, unread } = await games.readGames(game, Object.values(PLAYERS), { fromMs: 0, toMs: Date.parse('2100-01-01') });
      expect(unread).toEqual([]);
      expect(played.length).toBeGreaterThan(20);
      expect(played.every((row) => row.completed && row.atMs)).toBe(true);
      expect(games.readProgress(game, PLAYERS.main).unlockedThrough).toBeGreaterThanOrEqual(1);
    }
  });
});

describe.skipIf(!hasFfmpeg)('the demo piano, with ffmpeg: courses, backing tracks and albums', () => {
  const settings = async () => (await api.get('/display-config')).parsed;
  const openCourse = async (title, userId = 'guest') => {
    const wall = await api.fetchPath(listPath((await settings()).videos.collections[0].collections[0]));
    const { id } = wall.items.find((item) => item.title === title);
    return { id, ...await api.get(`/courses/${idSegment(id)}/playable?userId=${userId}`) };
  };

  it('makes every clip and puts each course on the wall with a poster', async () => {
    expect(counts).toMatchObject({ clips: CLIP_COUNT, clipsSkipped: 0 });
    const wall = await api.fetchPath(listPath((await settings()).videos.collections[0].collections[0]));
    expect(wall.items.map((item) => item.title).sort()).toEqual(COURSES.map((course) => course.title).sort());
    for (const item of wall.items) expect(decodeURIComponent(item.thumbnail)).toMatch(/show\.jpg$/);
  });

  it('opens a course on its named lessons, in order, five to sixty seconds each', async () => {
    const course = await openCourse('First Tunes');
    expect(course.info).toMatchObject({ title: 'First Tunes', summary: expect.any(String) });
    expect(course.isSequential).toBe(true);
    expect(course.items.map((item) => item.title)).toEqual(COURSES.find(({ folder }) => folder === 'first-tunes').lessons.map(({ title }) => title));
    for (const item of course.items) {
      expect(item.duration).toBeGreaterThanOrEqual(5);
      expect(item.duration).toBeLessThanOrEqual(60);
      expect(decodeURIComponent(item.thumbnail)).toMatch(/\d\d-[\w-]+\.jpg$/);
      expect(course.parents[item.parentId].title).toBe('First Tunes');
    }
  });

  it('is half finished for the main player, untouched for a guest, and on the wall and the desk', async () => {
    const { id, items } = await openCourse('First Tunes', PLAYERS.main);
    expect(items.map((item) => item.userWatched)).toEqual([true, true, true, false, false, false]);
    expect(items[3]).toMatchObject({ userPercent: 80, userPlayhead: expect.any(Number) });
    expect((await openCourse('First Tunes')).items.every((item) => item.userWatched === undefined)).toBe(true);
    const { courses } = await api.get(`/courses/progress?ids=${encodeURIComponent(id)}`);
    expect(courses[id]).toMatchObject({ total: 6, users: [{ id: PLAYERS.main, completed: 3 }] });
    const { players } = await api.get('/activity/recent');
    const [card] = players.find((player) => player.userId === PLAYERS.main).courses;
    expect(card).toMatchObject({ courseId: id, courseTitle: 'First Tunes', percent: 50, next: { id: items[3].contentId } });
  });

  it('saves progress for the person who plays a lesson', async () => {
    const before = await openCourse('Scales and Chords', PLAYERS.beginner);
    const { contentId, title, duration } = before.items[0];
    expect(before.items[0].userWatched).toBe(false);
    const report = buildWatchLogPayload({ contentId, title, seconds: duration, duration, userId: PLAYERS.beginner, engaged: true });
    expect(report.type).toBe('files');
    await api.recordPlaybackProgress.execute(report);
    expect((await openCourse('Scales and Chords', PLAYERS.beginner)).items.map((item) => item.userWatched)).toEqual([true, false, false, false]);
    expect((await openCourse('Scales and Chords', PLAYERS.main)).items[0].userWatched).toBe(false);
  });

  it('lists backing tracks for Play-along, and albums with their tracks for Music', async () => {
    const { playalong, music } = await settings();
    const { items } = await api.get(`/courses/${idSegment(playalong.show)}/playable?userId=guest`);
    expect(items.map((item) => item.title)).toEqual(['Ode to Joy', 'Twinkle, Twinkle', 'Greensleeves', 'Rainy Window Waltz', 'Canon in D', 'Largo from the New World']
      .map((title) => `${title} (left hand only)`));
    const { items: albums } = await api.fetchPath(listPath(music.collection));
    expect(albums.map((item) => item.title).sort()).toEqual(['Nearly Asleep', 'Old Songs', 'Pieces We Play', 'Written at Home']);
    for (const album of albums) {
      expect(decodeURIComponent(album.thumbnail)).toMatch(/show\.jpg$/);
      const tracks = toMusicTracks(await api.fetchPath(queuePath(album.id)));
      expect(tracks.length, album.title).toBeGreaterThanOrEqual(4);
      expect(tracks.every((track) => track.title && track.duration > 5 && track.album === album.title), album.title).toBe(true);
    }
  });
});

describe('running the piano seeder', () => {
  it.each(['2026-12-25', '2027-01-09', '2027-03-15', '2027-07-04'])('leaves the main player halfway through a piece on %s too', async (today) => {
    const other = { ...render(), mediaDir: undefined };
    await seed(other, { today, seed: 'dayside-demo-v1' });
    vi.setSystemTime(new Date(`${today}T23:00:00Z`));
    try {
      const { players } = await (await pianoApi({ ...other, mediaDir: home.mediaDir })).get('/activity/desk');
      const { piece } = players.find((player) => player.userId === PLAYERS.main);
      expect(piece.next.passageId).toBe('passage-3');
      expect(piece.passages[2].steps.done).toBeLessThan(piece.passages[2].steps.total);
    } finally {
      vi.setSystemTime(new Date('2026-12-23T02:00:00Z'));
    }
  });

  it('counts the clips it goes without, and writes no lessons, when ffmpeg is missing', async () => {
    const other = render();
    expect(await seed(other, { ffmpeg: path.join(other.work, 'not-here') })).toMatchObject({ clips: 0, clipsSkipped: CLIP_COUNT, lessonsWatched: 0, scores: PIECES.length });
    expect(fs.existsSync(path.join(other.mediaDir, 'video'))).toBe(false);
    expect(fs.existsSync(path.join(other.dataDir, 'users', PLAYERS.main, 'apps/piano/video-progress.yml'))).toBe(false);
  });

  it('writes nothing on a dry run and reports the same counts', async () => {
    const empty = render();
    const before = written(empty);
    expect(await seed(empty, { dryRun: true })).toEqual(counts);
    expect(written(empty)).toEqual(before);
    expect(fs.existsSync(empty.mediaDir)).toBe(false);
  });

  it('gives identical files for the same date and seed, twice over', async () => {
    const other = { ...render(), mediaDir: home.mediaDir };
    await seed(other);
    const once = written(other);
    expect(once).toEqual(asSeeded);
    await seed(other);
    expect(written(other)).toEqual(once);
  });

  it('works without a media folder', async () => {
    const other = { ...render(), mediaDir: undefined };
    expect(await seed(other)).toMatchObject({ scores: 0, clips: 0, clipsSkipped: CLIP_COUNT, lessonsWatched: 0 });
  });

  /** Every dated moment in the files, as instants. */
  const moments = (tree) => Object.values(tree).flatMap((folder) => Object.values(folder))
    .flatMap((file) => Buffer.from(file, 'base64').toString('utf8').match(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z/g) ?? []);
  const mtimes = ({ dataDir }) => Object.fromEntries(fs.readdirSync(dataDir, { recursive: true }).map((name) => [name, fs.statSync(path.join(dataDir, name)).mtimeMs]));

  /** Seeds at a time of day; what is there is never from the future, and a repeat a minute later writes nothing. */
  async function seedAt(household, today, time) {
    const now = new Date(`${today}T${time}:00-05:00`);
    const result = await seed(household, { today, now });
    const tree = written(household);
    expect(moments(tree).filter((moment) => moment > now.toISOString())).toEqual([]);
    const files = mtimes(household);
    expect(await seed(household, { today, now: new Date(now.getTime() + 60000) })).toEqual(result);
    expect(mtimes(household), 'a repeat run writes nothing').toEqual(files);
    return { result, tree };
  }

  it('fills today as the clock moves', async () => {
    const other = { ...render(), mediaDir: home.mediaDir };
    const morning = await seedAt(other, TODAY, '07:00');
    expect(moments(morning.tree).filter((moment) => moment > '2026-12-22T05:00:00Z')).toEqual([]);
    const midday = await seedAt(other, TODAY, '13:00');
    const evening = await seedAt(other, TODAY, '21:00');
    expect(midday.result.practiceTakes).toBeGreaterThan(morning.result.practiceTakes);
    for (const what of ['practiceTakes', 'exerciseAttempts', 'recordings', 'games']) expect(evening.result[what], what).toBeGreaterThan(midday.result[what]);
    expect(evening.tree).toEqual(asSeeded);
    // What was there in the morning is still there, unchanged, but for the running totals.
    const running = /practice\/|ladder\.yml|-log\.yml|video-progress\.yml/;
    for (const [name, content] of Object.entries(morning.tree[0]).filter(([file]) => !running.test(file))) expect(evening.tree[0][name], name).toBe(content);
  });

  it('starts a later day from the evening before', async () => {
    // The test above ends in the same files.
    const other = { ...render(asSeededHome), mediaDir: home.mediaDir };
    expect(written(other)).toEqual(asSeeded);
    const later = await seedAt(other, '2026-12-24', '21:00');
    const store = new YamlPianoAttemptStore({ usersDir: path.join(other.dataDir, 'users') });
    const attempts = store.list(PLAYERS.main, { limit: 5000 });
    expect(new Set(attempts.map((attempt) => attempt.attempt_id)).size).toBe(attempts.length);
    expect(new Set(attempts.map((attempt) => attempt.created_at.slice(0, 10))).has('2026-12-23')).toBe(true);
    expect(attempts.map((attempt) => attempt.created_at.slice(0, 10)).sort().at(-1)).toBe('2026-12-24');
    expect(Object.keys(later.tree[0]).some((name) => name.includes('attempts/2026-11-24'))).toBe(false);
  });

  it('leaves out only the piece that chance never puts where the demo needs it', async () => {
    const minuet = 'files-docs-sheet-music-recital-pieces-minuet-in-g-musicxml.yml';
    const unlucky = { today: '2026-12-20', seed: 'golden' };
    const other = { ...render(), mediaDir: undefined };
    const result = await seed(other, unlucky);
    expect(result).toMatchObject({ piecesLeftOut: 1, recordings: counts.recordings, exerciseAttempts: counts.exerciseAttempts, games: counts.games });
    const practised = path.join(other.dataDir, 'users', PLAYERS.main, 'apps/piano/practice');
    expect(fs.readdirSync(practised)).toHaveLength(3);
    expect(fs.readdirSync(practised)).not.toContain(minuet);
    const before = mtimes(other);
    expect(await seed(other, unlucky)).toEqual(result);
    expect(mtimes(other)).toEqual(before);
  });

  it('keeps a visitor\'s practice of a piece that is left out', async () => {
    const other = { ...render(), mediaDir: undefined };
    await seed(other, { today: '2026-12-19', seed: 'golden' });
    const piano = path.join(other.dataDir, 'users', PLAYERS.main, 'apps/piano');
    const minuet = () => Object.fromEntries(Object.entries(snapshotTree(piano)).filter(([name]) => /practice\/.*minuet|attempts\/.*demo-minuet/.test(name)));
    fs.appendFileSync(path.join(piano, 'practice/files-docs-sheet-music-recital-pieces-minuet-in-g-musicxml.yml'), '# played by a visitor\n');
    const theirs = minuet();
    expect(Object.keys(theirs).length).toBeGreaterThan(10);
    expect(await seed(other, { today: '2026-12-20', seed: 'golden' })).toMatchObject({ piecesLeftOut: 1 });
    expect(minuet()).toEqual(theirs);
  });

  it('finishes what a stopped run began, instead of taking its files for a visitor\'s', async () => {
    const [stopped, whole] = [render(), render()];
    for (const house of [stopped, whole]) await seed(house, { today: '2026-12-20', mediaDir: undefined });
    const remove = vi.spyOn(fs, 'unlinkSync').mockImplementation(() => { throw new Error('stopped'); });
    try { await expect(seed(stopped, { mediaDir: undefined })).rejects.toThrow('stopped'); } finally { remove.mockRestore(); }
    await seed(stopped, { mediaDir: undefined });
    await seed(whole, { mediaDir: undefined });
    expect(written(stopped)).toEqual(written(whole));
    expect(parse(fs.readFileSync(path.join(stopped.dataDir, NOTE), 'utf8'))).toEqual(parse(fs.readFileSync(path.join(whole.dataDir, NOTE), 'utf8')));
  });

  it('leaves what visitors played, changed or deleted, on the same day and later', async () => {
    const other = { ...render(), mediaDir: home.mediaDir };
    await seed(other, { now: new Date(`${TODAY}T13:00:00-05:00`) });
    const apps = path.join(other.dataDir, 'users', PLAYERS.main, 'apps');
    const text = (name) => fs.readFileSync(path.join(apps, name), 'utf8');
    const edit = (name, change) => { const value = parse(text(name)); change(value); fs.writeFileSync(path.join(apps, name), stringify(value)); };
    const practice = 'piano/practice/files-docs-sheet-music-recital-pieces-minuet-in-g-musicxml.yml';
    edit(practice, (record) => { record.learnCoach.evidence.at(-1).id = 'somebody-played-this'; });
    edit('piano/studio/demo-take-01.yml', (take) => { take.title = 'My favorite'; });
    fs.unlinkSync(path.join(apps, 'piano/studio/demo-take-02.yml'));
    fs.writeFileSync(path.join(apps, 'piano/studio/my-take.yml'), stringify({ id: 'my-take', title: 'My take', events: [] }));
    fs.writeFileSync(path.join(apps, 'checkers/games/1.yml'), stringify({ user_id: PLAYERS.main, result: 'win', completed: true }));
    if (hasFfmpeg) edit('piano/video-progress.yml', (lessons) => Object.assign(Object.values(lessons)[0], { percent: 33, lastPlayed: '2026-12-22T18:02:03.456Z' }));
    const theirs = [practice, 'piano/studio/demo-take-01.yml', 'piano/studio/my-take.yml', 'checkers/games/1.yml', 'checkers/ladder.yml'];
    const before = theirs.map(text);
    const minuet = () => fs.readdirSync(path.join(apps, 'piano/attempts'), { recursive: true }).filter((name) => name.includes('demo-minuet-in-g-')).sort();
    const [takes, checkers] = [minuet(), fs.readdirSync(path.join(apps, 'checkers/games'))];
    expect(takes.length).toBeGreaterThan(10);

    for (const today of [TODAY, '2026-12-24', '2026-12-25']) {
      await seed(other, { today });
      expect(theirs.map(text), today).toEqual(before);
      expect(minuet(), today).toEqual(takes);
      expect(fs.readdirSync(path.join(apps, 'checkers/games')), today).toEqual(checkers);
      expect(fs.existsSync(path.join(apps, 'piano/studio/demo-take-02.yml')), today).toBe(false);
      if (hasFfmpeg) expect(Object.values(parse(text('piano/video-progress.yml'))).filter((lesson) => lesson.percent === 33), today).toHaveLength(1);
    }
    expect(fs.existsSync(path.join(other.dataDir, NOTE))).toBe(true);
  });
});

describe('a piano with no settings, no video library and no devices', () => {
  it('still answers its settings and its home desk', async () => {
    const bare = render();
    fs.rmSync(path.join(bare.dataDir, 'household/piano'), { recursive: true });
    const { get } = await pianoApi(bare);
    expect((await get('/display-config')).parsed).toEqual({});
    expect(await get('/activity/recent')).toEqual({ players: [] });
    expect((await get('/activity/desk')).players.every((player) => player.piece === null)).toBe(true);
  });
});
