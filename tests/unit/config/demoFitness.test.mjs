// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import express from 'express';
import request from 'supertest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse, stringify } from 'yaml';
import { readContent } from '../../../tools/config/demo/content.mjs';
import { seedFitness } from '../../../tools/config/demo/fitness.mjs';
import { drawPoster } from '../../../tools/config/demo/fitnessPosters.mjs';
import { CLIP_LIBRARY, makeClips } from '../../../tools/config/demo/fitnessClips.mjs';
import { shiftDate } from '../../../tools/config/demo/random.mjs';
import { computeMomentum } from '../../../__app_modules/wellness/fitness/browser/widgets/FitnessMomentum/momentum.js';
import { resolveSessionTitle } from '../../../__app_modules/wellness/fitness/browser/widgets/FitnessSessionsWidget/sessionDisplay.js';
import { getModuleManifest } from '../../../__app_modules/wellness/fitness/browser/index.js';
import { EQUIPMENT, EQUIPMENT_PICTURES, drawGym } from '../../../tools/config/demo/equipmentPictures.mjs';
import { PICTURES, POSES, drawExercises } from '../../../tools/config/demo/exercisePictures.mjs';
import { YamlExerciseLibraryRepository } from '../../../__capabilities/exercise-catalog/server/adapters/YamlExerciseLibraryRepository.mjs';
import { SkylineGliderCourseCatalog } from '../../../__app_modules/wellness/fitness/server/adapters/SkylineGliderCourseCatalog.mjs';
import { SkylineInvadersLevelCatalog } from '../../../__app_modules/wellness/fitness/server/adapters/SkylineInvadersLevelCatalog.mjs';
import { YamlWorkoutRepository } from '../../../__app_modules/wellness/fitness/server/adapters/YamlWorkoutRepository.mjs';
import { YamlCycleRaceDatastore } from '../../../__app_modules/wellness/fitness/server/adapters/persistence/YamlCycleRaceDatastore.mjs';
import { YamlReflexBallRunDatastore } from '../../../__app_modules/wellness/fitness/server/adapters/persistence/YamlReflexBallRunDatastore.mjs';
import { YamlSessionDatastore } from '../../../__app_modules/wellness/fitness/server/adapters/persistence/YamlSessionDatastore.mjs';
import { YamlSkylineGliderProgressDatastore } from '../../../__app_modules/wellness/fitness/server/adapters/persistence/YamlSkylineGliderProgressDatastore.mjs';
import { YamlSkylineGliderRunDatastore } from '../../../__app_modules/wellness/fitness/server/adapters/persistence/YamlSkylineGliderRunDatastore.mjs';
import { YamlSkylineInvadersRunDatastore } from '../../../__app_modules/wellness/fitness/server/adapters/persistence/YamlSkylineInvadersRunDatastore.mjs';
import { CycleRaceService } from '../../../__app_modules/wellness/fitness/server/application/services/CycleRaceService.mjs';
import { FitnessUserHydrator } from '../../../__app_modules/wellness/fitness/server/application/services/FitnessUserHydrator.mjs';
import { ReflexBallRunService } from '../../../__app_modules/wellness/fitness/server/application/services/ReflexBallRunService.mjs';
import { SessionService } from '../../../__app_modules/wellness/fitness/server/application/services/SessionService.mjs';
import { SkylineGliderProgressService } from '../../../__app_modules/wellness/fitness/server/application/services/SkylineGliderProgressService.mjs';
import { QuerySessions } from '../../../__app_modules/wellness/fitness/server/application/usecases/QuerySessions.mjs';
import { FileAdapter } from '../../../__backend/src/1_adapters/content/media/files/FileAdapter.mjs';
import { FitnessConfigProjection } from '../../../__app_modules/wellness/fitness/server/adapters/FitnessConfigProjection.mjs';
import { createFitnessPlayableModule } from '../../../__app_modules/wellness/fitness/server/composition/fitnessApi.mjs';
import { FitnessContentService } from '../../../__app_modules/wellness/fitness/server/application/services/FitnessContentService.mjs';
import { MemorableStrategy } from '../../../__app_modules/wellness/fitness/server/application/suggestions/MemorableStrategy.mjs';
import { NextUpStrategy } from '../../../__app_modules/wellness/fitness/server/application/suggestions/NextUpStrategy.mjs';
import { ResumeStrategy } from '../../../__app_modules/wellness/fitness/server/application/suggestions/ResumeStrategy.mjs';
import { DiscoveryStrategy } from '../../../__app_modules/wellness/fitness/server/application/suggestions/DiscoveryStrategy.mjs';
import { FitnessSuggestionService } from '../../../__app_modules/wellness/fitness/server/application/suggestions/FitnessSuggestionService.mjs';
import { createFitnessRouter } from '../../../__app_modules/wellness/fitness/server/api/fitness.mjs';
import * as contentScope from '../../../__app_modules/wellness/fitness/server/application/contentScope.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const TODAY = '2026-12-22'; // a Tuesday
const WEEKLY_RIDE_GOAL = 3; // the main rider's
const PEOPLE = Object.fromEntries(Object.entries(readContent('fitness/people')).map(([role, { user }]) => [role, user]));
const { zones: ZONES, courses: COURSES } = readContent('fitness/rules');
const CLIPS = Object.keys(readContent('fitness/videos')).length * Object.values(readContent('fitness/episodes')).flatMap((season) => Object.keys(season)).length;
const noLog = { debug() {}, info() {}, warn() {}, error() {} };

let work;
const render = (name) => {
  const values = path.join(work, 'demo.values');
  fs.writeFileSync(values, 'HOUSEHOLD_NAME=The Oyl House\nTIMEZONE=America/New_York\nPUBLIC_HOST=dayside.example.com\nLAN_HOST=192.0.2.20:3111\n');
  const dataDir = path.join(work, name);
  const run = spawnSync('bash', [path.join(ROOT, 'tools/config/render-examples.sh'), path.join(ROOT, '__docs/configuration/demo/data'), dataDir, values], { encoding: 'utf8' });
  expect(run.stderr).toBe('');
  return dataDir;
};
const profile = (dataDir, id) => {
  const file = path.join(dataDir, 'users', id, 'profile.yml');
  return fs.existsSync(file) ? parse(fs.readFileSync(file, 'utf8')) : null;
};
const seed = (dataDir, today = TODAY, more = {}) => seedFitness({
  dataDir, today, seed: 'test', timeZone: 'America/New_York',
  users: fs.readdirSync(path.join(dataDir, 'users')).map((id) => ({ id, name: profile(dataDir, id).display_name })), ...more,
});
const config = (dataDir) => parse(fs.readFileSync(path.join(dataDir, 'household/fitness/config.yml'), 'utf8'));
const configServiceFor = (dataDir) => ({ getHouseholdPath: (relative) => path.join(dataDir, 'household', relative || ''), getDefaultHouseholdId: () => 'default' });
const snapshot = (dir) => Object.fromEntries(fs.readdirSync(dir, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile() && !entry.parentPath.includes('_index'))
  .map((entry) => path.join(entry.parentPath, entry.name))
  .map((file) => [path.relative(dir, file), fs.readFileSync(file, 'utf8')]));

let dataDir;
let counts;
let configService;
let sessionStore;
beforeAll(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'demo-fitness-test-'));
  dataDir = render('main');
  counts = await seed(dataDir);
  configService = configServiceFor(dataDir);
  sessionStore = new YamlSessionDatastore({ configService, mediaRoot: path.join(work, 'media'), logger: noLog });
}, 60000);
afterAll(() => { vi.useRealTimers(); fs.rmSync(work, { recursive: true, force: true }); });

describe('the Fitness settings', () => {
  it('name only people who exist, and match the zones and courses the history was made with', () => {
    const settings = config(dataDir);
    const hydrated = new FitnessUserHydrator({ profileReader: { getProfile: (id) => profile(dataDir, id) }, logger: noLog }).hydrateConfig(settings);
    for (const user of [...hydrated.users.primary, ...hydrated.users.family]) expect(user.name).toBe(profile(dataDir, user.id).display_name);
    const ids = [...hydrated.users.primary, ...hydrated.users.family].map((user) => user.id);
    for (const id of Object.values(PEOPLE)) expect(ids).toContain(id);
    expect(hydrated.users.primary.find((user) => user.id === PEOPLE.mainRider).hr).toBe(90001);
    expect(settings.zones.map((zone) => [zone.id, zone.min, zone.rings])).toEqual([...ZONES].reverse().map((zone) => [zone.id, zone.from, zone.rings]));
    expect(settings.cycle_game.featured_courses).toMatchObject(COURSES);
  });

  it('send every menu entry to a screen or game that exists', () => {
    const { content, screens } = config(dataDir);
    const menus = new Map(content.app_menus.map((menu) => [menu.id, menu]));
    for (const { type, target } of content.nav_items) {
      if (type === 'screen') expect(screens[target.screen_id]).toBeTruthy();
      if (type === 'module_menu') expect(menus.get(target.menu_id).items.length).toBeGreaterThan(0);
      if (type === 'module_direct') expect(getModuleManifest(target.module_id), target.module_id).toBeTruthy();
    }
    for (const { items } of menus.values()) for (const { id } of items) expect(getModuleManifest(id), id).toBeTruthy();
  });
});

describe('the workout history', () => {
  it('reads back whole through the session list the home screen uses', async () => {
    vi.useFakeTimers({ now: new Date(TODAY + 'T17:00:00Z'), toFake: ['Date'] });
    const query = new QuerySessions({ sessionService: new SessionService({ sessionStore, defaultHouseholdId: 'default', logger: noLog }), logger: noLog });
    const { sessions, total } = await query.execute({ since: '100d', limit: 500 });
    vi.useRealTimers();
    expect(total).toBe(counts.sessions);
    expect(total).toBeGreaterThan(35);
    for (const session of sessions) {
      expect(session.totalRings).toBeGreaterThan(0);
      expect(resolveSessionTitle(session)).not.toBe('Workout');
      expect(session.date >= '2026-09-28' && session.date <= TODAY).toBe(true);
    }
    const riders = Map.groupBy(sessions.flatMap((session) => Object.keys(session.participants)), (id) => id);
    expect([...riders.keys()].sort()).toEqual(Object.values(PEOPLE).sort());
    expect(sessions.some((session) => session.voiceMemos?.length)).toBe(true);

    const momentum = computeMomentum(sessions, [{ id: PEOPLE.mainRider, name: 'x' }], { now: Date.parse(TODAY + 'T17:00:00Z') });
    expect(momentum.members[0].weeks.every((week) => week.rings > 0)).toBe(true);
  });

  it('shows the video each workout followed, with its poster', async () => {
    const sessions = await sessionStore.findInRange('2026-12-14', TODAY);
    const followed = sessions.filter((session) => session.media?.primary);
    expect(followed.length).toBeGreaterThanOrEqual(5);
    for (const { media } of followed) {
      expect(media.primary.showTitle).toBeTruthy();
      expect(media.primary.contentId.startsWith(`${media.primary.grandparentId}/`)).toBe(true);
    }
    expect(Math.max(...followed.map((session) => session.maxSufferScore))).toBeGreaterThan(5);
  });

  it('stores heart rates that agree with the totals', async () => {
    const [summary] = await sessionStore.findByDate(shiftDate(TODAY, -1));
    const session = await sessionStore.findById(summary.sessionId);
    expect(session.integrity).toBeUndefined();
    expect(session.summary.participants[PEOPLE.mainRider].hr_avg).toBeGreaterThan(110);
    expect(session.summary.rings.total).toBe(session.treasureBox.totalRings);
  });

  const rides = async (dir, monday) => {
    const store = new YamlSessionDatastore({ configService: configServiceFor(dir), mediaRoot: path.join(work, 'media'), logger: noLog });
    const found = await store.findInRange(monday, shiftDate(monday, 6));
    return found.filter((session) => session.participants[PEOPLE.mainRider]).length;
  };

  it('leaves the main rider one ride short this week and on goal before that', async () => {
    expect(await rides(dataDir, '2026-12-21')).toBe(WEEKLY_RIDE_GOAL - 1);
    for (const monday of ['2026-12-14', '2026-12-07', '2026-11-30', '2026-11-23']) expect(await rides(dataDir, monday)).toBe(WEEKLY_RIDE_GOAL);
  });

  it('is repeatable, moves forward, and keeps a workout somebody else saved', async () => {
    const other = render('other');
    await seed(other);
    const first = snapshot(path.join(other, 'household/fitness'));
    expect(first).toEqual(snapshot(path.join(dataDir, 'household/fitness')));
    await seed(other);
    expect(snapshot(path.join(other, 'household/fitness'))).toEqual(first);

    // Somebody saves a workout of their own, renames one of the seeder's and deletes another.
    const [source] = await sessionStore.findByDate(shiftDate(TODAY, -1));
    const log = path.join(other, 'household/fitness/log');
    const saved = parse(fs.readFileSync(path.join(log, source.date, source.sessionId + '.yml'), 'utf8'));
    const mine = path.join(log, '2026-09-25/20260925120000.yml');
    fs.mkdirSync(path.dirname(mine), { recursive: true });
    fs.writeFileSync(mine, stringify({
      ...saved, sessionId: '20260925120000', metadata: {},
      session: { ...saved.session, id: '20260925120000', date: '2026-09-25', start: '2026-09-25 12:00:00', end: '2026-09-25 12:45:00' },
    }));
    const store = new YamlSessionDatastore({ configService: configServiceFor(other), mediaRoot: path.join(work, 'media'), logger: noLog });
    const [renamed] = await store.findByDate('2026-12-17');
    const renamedFile = path.join(log, '2026-12-17', renamed.sessionId + '.yml');
    const changed = parse(fs.readFileSync(renamedFile, 'utf8'));
    fs.writeFileSync(renamedFile, stringify({ ...changed, strava: { ...changed.strava, name: 'Renamed' } }));
    const [gone] = await store.findByDate('2026-12-16');
    await store.delete(gone.sessionId);
    const workoutFiles = () => Object.fromEntries(Object.entries(snapshot(log)).filter(([file]) => /^\d{4}-/.test(file)));
    const before = workoutFiles();

    await seed(other, '2026-12-29');
    expect(workoutFiles()).toMatchObject(before);
    expect(await store.findByDate('2026-12-16')).toEqual([]);
    expect(await rides(other, '2026-12-21')).toBe(WEEKLY_RIDE_GOAL);
    expect(await rides(other, '2026-12-28')).toBe(WEEKLY_RIDE_GOAL - 1);
  }, 60000);

  it('follows the clock through the day and the week, one ride short all the way', async () => {
    const live = render('live');
    const at = (time) => seed(live, time.slice(0, 10), { now: new Date(time + ':00-05:00') });
    const store = new YamlSessionDatastore({ configService: configServiceFor(live), mediaRoot: path.join(work, 'media'), logger: noLog });
    const titles = async (date) => (await store.findByDate(date)).map(resolveSessionTitle);

    await at('2026-12-21T07:00');
    expect(await rides(live, '2026-12-21')).toBe(0);
    expect(await rides(live, '2026-12-14')).toBe(WEEKLY_RIDE_GOAL);
    await at('2026-12-21T07:49');
    expect(await rides(live, '2026-12-21')).toBe(1);

    await at('2026-12-22T07:00');
    expect(await titles('2026-12-22')).toEqual([]);
    const morning = snapshot(path.join(live, 'household/fitness'));
    expect(await at('2026-12-22T13:00')).toMatchObject({ sessions: 0 });
    expect(snapshot(path.join(live, 'household/fitness'))).toEqual(morning);
    await at('2026-12-22T21:00');
    expect(await titles('2026-12-22')).toHaveLength(1);
    expect(snapshot(path.join(live, 'household/fitness/log'))).toEqual(snapshot(path.join(dataDir, 'household/fitness/log')));

    for (const day of ['22', '24', '25', '26', '27']) {
      await at(`2026-12-${day}T23:50`);
      expect(await rides(live, '2026-12-21'), day).toBe(WEEKLY_RIDE_GOAL - 1);
    }
    expect(await titles('2026-12-24')).toEqual(['Glider Ride']);
    await at('2026-12-28T08:45');
    expect(await rides(live, '2026-12-21')).toBe(WEEKLY_RIDE_GOAL);
    expect(await rides(live, '2026-12-28')).toBe(WEEKLY_RIDE_GOAL - 1);
  }, 60000);

  it('writes nothing on a dry run', async () => {
    const dry = render('dry');
    const before = snapshot(dry);
    expect(await seed(dry, TODAY, { dryRun: true })).toEqual(counts);
    expect(snapshot(dry)).toEqual(before);
  });
});

describe('races, games and workouts', () => {
  it('fill the race ladder', async () => {
    const service = new CycleRaceService({ datastore: new YamlCycleRaceDatastore({ configService, logger: noLog }), logger: noLog });
    const ladder = await service.getLadder({ cycleGameConfig: config(dataDir).cycle_game, week: '2026-W51' });
    expect(ladder.standings.map((row) => row.userId).sort()).toEqual([PEOPLE.mainRider, PEOPLE.secondRider].sort());
    expect(ladder.allTimeRecord).toBeTruthy();
  });

  it('fill the game boards', async () => {
    const runStore = new YamlSkylineGliderRunDatastore({ configService });
    const progress = new SkylineGliderProgressService({ runStore, progressStore: new YamlSkylineGliderProgressDatastore({ configService }), logger: noLog });
    const world = await progress.worldFor(new SkylineGliderCourseCatalog({ configService, logger: noLog }).world(), PEOPLE.secondRider);
    const done = world.zones.flatMap((zone) => zone.acts).filter((act) => act.status === 'completed');
    expect(done.length).toBeGreaterThan(0);
    expect(done[0].best.bells).toBeGreaterThan(0);

    expect(new SkylineInvadersLevelCatalog({ configService, logger: noLog }).world().levels).toHaveLength(4);
    expect(await new YamlSkylineInvadersRunDatastore({ configService }).findAll()).toHaveLength(counts.invaderRuns);

    const ball = new ReflexBallRunService({ datastore: new YamlReflexBallRunDatastore({ configService }), loadConfig: () => config(dataDir), logger: noLog });
    const board = await ball.board({ userId: PEOPLE.secondRider, since: '2026-12-14T09:00:00Z' });
    expect(board.best.streak).toBeGreaterThan(10);
  });

  it('build workouts only from exercises on the shelf', () => {
    const shelf = new YamlExerciseLibraryRepository({ indexPath: path.join(dataDir, 'household/fitness/exercise-index.yml'), logger: noLog }).load();
    const workouts = new YamlWorkoutRepository({ configService, logger: noLog });
    const all = shelf.findExercises({});
    expect(all).toHaveLength(24);
    expect(all.map(({ image }) => path.basename(image, '.png')).sort()).toEqual(Object.keys(POSES).sort());
    for (const { slug } of all) {
      const { groups, targetMuscles, equipment } = shelf.getExercise(slug);
      for (const group of groups) expect(shelf.findExercises({ group }).map((found) => found.slug), slug).toContain(slug);
      for (const muscle of targetMuscles) expect(shelf.findExercises({ muscle }).map((found) => found.slug), slug).toContain(slug);
      expect(equipment, slug).toHaveLength(1);
    }
    const list = workouts.list();
    expect(list).toHaveLength(3);
    for (const { id } of list) {
      for (const { slug } of workouts.get(id).groups.flatMap((group) => group.exercises)) expect(shelf.getExercise(slug), slug).toBeTruthy();
    }
  });
});

describe('exercise pictures', () => {
  it('are drawn once, and leave a picture somebody chose', () => {
    const mediaDir = path.join(work, 'exercise-pictures');
    fs.mkdirSync(path.join(mediaDir, PICTURES), { recursive: true });
    fs.writeFileSync(path.join(mediaDir, PICTURES, 'plank.png'), 'chosen');
    expect(drawExercises({ mediaDir })).toBe(Object.keys(POSES).length - 1);
    expect(drawExercises({ mediaDir })).toBe(0);
    expect(fs.readFileSync(path.join(mediaDir, PICTURES, 'plank.png'), 'utf8')).toBe('chosen');
    const pictures = fs.readdirSync(path.join(mediaDir, PICTURES)).map((name) => fs.readFileSync(path.join(mediaDir, PICTURES, name)).toString('base64'));
    expect(new Set(pictures).size).toBe(Object.keys(POSES).length);
    expect(drawExercises({ mediaDir: undefined })).toBe(0);
  });
});

describe('equipment pictures', () => {
  it('are there for everything in the gym, once, and leave a picture somebody chose', () => {
    const mediaDir = path.join(work, 'equipment-pictures');
    fs.mkdirSync(path.join(mediaDir, EQUIPMENT_PICTURES), { recursive: true });
    fs.writeFileSync(path.join(mediaDir, EQUIPMENT_PICTURES, 'low_step.png'), 'chosen');
    const { equipment } = parse(fs.readFileSync(path.resolve('__docs/configuration/demo/data/household/fitness/config.example.yml'), 'utf8'));
    expect(Object.keys(EQUIPMENT).sort()).toEqual([...equipment.map(({ id }) => id), 'equipment'].sort());
    expect(drawGym({ mediaDir })).toBe(Object.keys(EQUIPMENT).length - 1);
    expect(drawGym({ mediaDir })).toBe(0);
    expect(fs.readFileSync(path.join(mediaDir, EQUIPMENT_PICTURES, 'low_step.png'), 'utf8')).toBe('chosen');
  });
});

describe('a household with no Fitness settings', () => {
  it('gets a reason the screen can explain', async () => {
    const app = express().use('/', createFitnessRouter({ contentScope,
      fitnessContentService: { getConfig: async () => null }, configService, logger: noLog,
    }));
    const response = await request(app).get('/');
    expect(response.status).toBe(404);
    expect(response.body.code).toBe('FITNESS_NOT_SET_UP');
  });
});

describe('workout videos', () => {
  it('are made up, say so, and never reach the starter library', () => {
    const packs = path.join(ROOT, '__capabilities/starter-library/packs');
    const library = fs.readdirSync(packs).map((pack) => fs.readFileSync(path.join(packs, pack, 'pack.json'), 'utf8')).join('\n').toLowerCase();
    for (const [id, { title }] of Object.entries(readContent('fitness/videos'))) {
      expect(library, id).not.toContain(`"${id}"`);
      expect(library, title).not.toContain(`"${title.toLowerCase()}"`);
    }
  });

  it('are skipped, and counted, without a media folder or ffmpeg', () => {
    expect(counts).toMatchObject({ clips: 0, clipsSkipped: CLIPS });
  });

  it('have a different poster for every title', () => {
    const look = { background: '#16425b', accent: '#f4d35e', figure: 'cyclist', scenery: 'waves' };
    const [one, other, wide] = [{ title: 'Cast Off' }, { title: 'Full Steam' }, { title: 'Cast Off', wide: true }].map((more) => drawPoster({ ...look, ...more }));
    for (const picture of [one, other, wide]) expect(picture.subarray(0, 2).toString('hex')).toBe('ffd8');
    expect(one.equals(other)).toBe(false);
    expect(one.equals(wide)).toBe(false);
  });

  it('say so when ffmpeg is missing, and leave the media folder alone', async () => {
    const mediaDir = path.join(work, 'no-ffmpeg');
    const result = await seed(render('no-ffmpeg-data'), TODAY, { mediaDir, ffmpeg: path.join(work, 'not-here'), dryRun: true });
    expect(result).toMatchObject({ clips: 0, clipsSkipped: CLIPS });
    expect(makeClips({ mediaDir, ffmpeg: path.join(work, 'not-here') })).toEqual({ clips: 0, clipsSkipped: CLIPS });
    expect(fs.existsSync(mediaDir)).toBe(false);
  });

  it.skipIf(spawnSync('ffmpeg', ['-version']).status !== 0)('fill the menu, open a show and play, all from local files', async () => {
    const mediaDir = path.join(work, 'clips');
    expect(makeClips({ mediaDir })).toEqual({ clips: CLIPS, clipsSkipped: 0 });
    // A folder from an earlier version gets the drawn posters; a picture somebody chose stays.
    const cover = path.join(mediaDir, CLIP_LIBRARY, 'cycling/sea-legs-cycling/show.jpg');
    const chosen = path.join(mediaDir, CLIP_LIBRARY, 'conditioning/greenwood-circuit/show.jpg');
    const drawn = fs.readFileSync(cover);
    fs.writeFileSync(cover, spawnSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=240x360', '-frames:v', '1', '-f', 'mjpeg', '-']).stdout);
    fs.copyFileSync(path.join(mediaDir, CLIP_LIBRARY, 'stretch/honey-pot-stretches/show.jpg'), chosen);
    const theirs = fs.readFileSync(chosen);
    makeClips({ mediaDir });
    expect(fs.readFileSync(cover).equals(drawn)).toBe(true);
    expect(fs.readFileSync(chosen).equals(theirs)).toBe(true);
    const files = new FileAdapter({ mediaBasePath: mediaDir });
    const settings = config(dataDir);
    const householdConfig = { ...configService, getHouseholdAppConfig: (_id, app) => (app === 'fitness' ? settings : null) };
    const playable = createFitnessPlayableModule({
      configService: householdConfig, fitnessConfig: settings, logger: noLog,
      contentRegistry: { get: (source) => (source === 'files' ? files : null) },
    });
    const { fitnessConfigService, fitnessPlayableService, fitnessContentCatalog } = playable;
    const app = express().use('/', createFitnessRouter({ contentScope,
      fitnessConfigService, fitnessPlayableService, configService: householdConfig, logger: noLog,
      fitnessContentService: new FitnessContentService({ fitnessConfigService, contentCatalog: fitnessContentCatalog, userHydrator: null }),
    }));

    const everything = settings.content.nav_items.find((item) => item.type === 'collection_group').target.collection_ids;
    const categories = settings.content.nav_items.filter((item) => item.type === 'collection').map((item) => item.target.collection_id);
    // Workout shows installed from the Starter Library come last.
    expect(everything).toEqual([...categories, 'starter:fitness']);
    // The app opens a group by asking for each of its folders.
    const cards = [];
    for (const category of categories) {
      const menu = await request(app).get(`/menu/${encodeURIComponent(category)}`);
      expect(menu.status).toBe(200);
      expect(menu.body.items.length, category).toBeGreaterThan(0);
      cards.push(...menu.body.items);
    }
    expect(cards.map((item) => item.label).sort()).toEqual(Object.values(readContent('fitness/videos')).map((show) => show.title).sort());

    const mediaFile = (url) => path.join(mediaDir, decodeURIComponent(url.replace('/api/v1/proxy/media/stream/', '')));
    for (const card of cards) {
      expect(card.type).toBe('show');
      expect(fs.existsSync(mediaFile(card.image)), card.image).toBe(true);
      const show = await request(app).get(`/show/${encodeURIComponent(card.id.replace('files:', ''))}/playable`);
      expect(show.status).toBe(200);
      expect(show.body.info.type).toBe('show');
      expect(fs.readFileSync(path.join(mediaDir, card.id.replace('files:', ''), 'metadata.yml'), 'utf8')).toContain('placeholder: true');
      // Enough to fill the page, every one under a season with the show's poster.
      expect(show.body.items.length, card.label).toBeGreaterThanOrEqual(10);
      expect(Object.keys(show.body.parents).length, card.label).toBeGreaterThan(1);
      for (const season of Object.values(show.body.parents)) expect(fs.existsSync(mediaFile(season.thumbnail))).toBe(true);
      for (const episode of show.body.items) expect(show.body.parents[episode.parentId], episode.id).toBeDefined();
      for (const episode of show.body.items) {
        expect(episode.duration).toBeGreaterThanOrEqual(7 * 60);
        expect(episode.duration).toBeLessThanOrEqual(36 * 60);
        expect(episode.grandparentTitle).toBe(card.label);
        expect(fs.existsSync(mediaFile(episode.image)), episode.image).toBe(true);
        const stream = await files.mintStream(episode.id.replace('files:', ''));
        expect(stream.kind).toBe('found');
        expect(fs.statSync(mediaFile(stream.url)).size).toBeGreaterThan(10000);
      }
    }
    const outside = path.join(mediaDir, 'video/home-movies');
    fs.mkdirSync(outside, { recursive: true });
    fs.copyFileSync(path.join(mediaDir, CLIP_LIBRARY, 'stretch/honey-pot-stretches/01-warm-up.mp4'), path.join(outside, 'birthday.mp4'));
    expect((await request(app).get(`/show/${encodeURIComponent('video/home-movies')}/playable`)).status).toBe(403);

    vi.useFakeTimers({ now: new Date(TODAY + 'T23:00:00Z'), toFake: ['Date'] });
    const service = new FitnessSuggestionService({
      strategies: [new ResumeStrategy(), new NextUpStrategy(), new MemorableStrategy(), new DiscoveryStrategy()],
      fitnessConfigService, fitnessPlayableService, contentCatalog: fitnessContentCatalog,
      sessionService: new SessionService({ sessionStore, defaultHouseholdId: 'default', logger: noLog }), sessionDatastore: sessionStore, logger: noLog,
    });
    // Past efforts are picked at random, and one whose show is already up is dropped: look a few times.
    const kinds = new Set();
    for (let look = 0; look < 6; look += 1) {
      const { suggestions } = await service.getSuggestions({ gridSize: 8 });
      expect(suggestions).toHaveLength(8);
      for (const { contentId, type } of suggestions) {
        expect(contentId).toMatch(/^files:video\/workouts\//);
        kinds.add(type);
      }
    }
    vi.useRealTimers();
    for (const kind of ['next_up', 'memorable', 'discovery']) expect([...kinds]).toContain(kind);
  }, 180000);
});
