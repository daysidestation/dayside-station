import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import request from 'supertest';
import { PEOPLE, seedPersonal } from '../../../tools/config/demo/personal.mjs';
import { PAPER } from '../../../tools/config/demo/personal-reading.mjs';
import { ARTICLES } from '../../../tools/config/demo/personal-articles.mjs';
import { openData } from '../../../tools/config/demo/personal-files.mjs';
import { createHarvestedLifelogAggregator } from '../../../__capabilities/lifelog/server/composition.mjs';
import { YamlLifePlanStore } from '../../../__app_modules/personal/life/server/adapters/persistence/YamlLifePlanStore.mjs';
import { YamlCeremonyRecordStore } from '../../../__app_modules/personal/life/server/adapters/persistence/YamlCeremonyRecordStore.mjs';
import { YamlLifeplanMetricsStore } from '../../../__app_modules/personal/life/server/adapters/persistence/YamlLifeplanMetricsStore.mjs';
import { YamlReviewStore } from '../../../__app_modules/personal/life/server/adapters/persistence/YamlReviewStore.mjs';
import { calculateGoalProgress } from '../../../__app_modules/personal/life/server/domain/services/ProgressCalculator.mjs';
import { followUpStatus } from '../../../__app_modules/personal/life/server/domain/review/reviewRules.mjs';
import { YamlGratitudeDatastore } from '../../../__app_modules/personal/gratitude/server/adapters/persistence/YamlGratitudeDatastore.mjs';
import { installWeeklyReview } from '../../../__app_modules/personal/weekly-review/server/composition.mjs';
import { createPersonalNotes } from '../../../__app_modules/personal/notes/server/composition.mjs';
import { createNotesRouter } from '../../../__backend/src/4_api/v1/routers/notes.mjs';
import { createTriageRuntime } from '../../../__app_modules/personal/triage/server/composition.mjs';
import { createFeedServices } from '../../../__app_modules/media/feed/server/composition.mjs';
import { FeedContentService } from '../../../__app_modules/media/feed/server/application/services/FeedContentService.mjs';
import { FeedPoolManager } from '../../../__app_modules/media/feed/server/application/services/FeedPoolManager.mjs';
import { ScrollConfigLoader } from '../../../__app_modules/media/feed/server/application/services/ScrollConfigLoader.mjs';
import { YamlFeedQueryRepository } from '../../../__app_modules/media/feed/server/adapters/YamlFeedQueryRepository.mjs';
import { YamlSavedArticleStore } from '../../../__app_modules/media/feed/server/adapters/persistence/YamlSavedArticleStore.mjs';
import { NodeApplicationScheduler } from '../../../__backend/src/1_adapters/scheduling/NodeApplicationScheduler.mjs';
import { HeadlineFeedAdapter } from '../../../__app_modules/media/feed/server/adapters/sources/HeadlineFeedAdapter.mjs';
import { TodoistFeedAdapter } from '../../../__app_modules/media/feed/server/adapters/sources/TodoistFeedAdapter.mjs';
import { GoodreadsFeedAdapter } from '../../../__app_modules/media/feed/server/adapters/sources/GoodreadsFeedAdapter.mjs';
import { GratitudeFeedAdapter } from '../../../__app_modules/media/feed/server/adapters/sources/GratitudeFeedAdapter.mjs';
import { EditionService } from '../../../__app_modules/media/newsreporter/server/application/EditionService.mjs';
import { YamlEditionDatastore } from '../../../__app_modules/media/newsreporter/server/adapters/persistence/YamlEditionDatastore.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const TODAY = '2026-12-22';
const ZONE = 'America/New_York';
const logger = { debug() {}, info() {}, warn() {}, error() {}, child() { return this; } };
const { organizer: OWNER, rider: RIDER, little: LITTLE, detective: DETECTIVE } = PEOPLE;
const users = Object.values(PEOPLE).map((id) => ({ id, name: id }));
const works = [];

function render() {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'demo-personal-'));
  works.push(work);
  const values = path.join(work, 'demo.values');
  fs.writeFileSync(values, 'HOUSEHOLD_NAME=The Oyl House\nTIMEZONE=America/New_York\nPUBLIC_HOST=dayside.example.com\nLAN_HOST=192.0.2.20:3111\n');
  const dataDir = path.join(work, 'data');
  const run = spawnSync('bash', [path.join(ROOT, 'tools/config/render-examples.sh'), path.join(ROOT, '__docs/configuration/demo/data'), dataDir, values], { encoding: 'utf8' });
  expect(run.stderr).toBe('');
  return { dataDir, mediaDir: path.join(work, 'media') };
}
const seedAt = (dirs, today = TODAY, extra = {}) => seedPersonal({ ...dirs, today, seed: 'test', timeZone: ZONE, users, ...extra });
function snapshot(dir) {
  if (!fs.existsSync(dir)) return {};
  return Object.fromEntries(fs.readdirSync(dir, { recursive: true }).map(String).sort()
    .filter((name) => fs.statSync(path.join(dir, name)).isFile())
    .map((name) => [name, fs.readFileSync(path.join(dir, name)).toString('base64')]));
}

let dirs;
let data;
let counts;
beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-22T17:00:00Z') });
  dirs = render();
  counts = await seedAt(dirs);
  data = openData(dirs.dataDir, OWNER);
}, 60000);
afterAll(() => {
  vi.useRealTimers();
  for (const work of works) fs.rmSync(work, { recursive: true, force: true });
});

const configService = () => ({
  getDataDir: () => dirs.dataDir, getHeadOfHousehold: () => OWNER, getDefaultHouseholdId: () => 'default', getTimezone: () => ZONE, getHouseholdTimezone: () => ZONE,
  getHouseholdPath: (relative) => path.join(dirs.dataDir, 'household', relative || ''),
  getHouseholdAppConfig: (_, app) => data.household.read(`${app}/config`),
});

describe('people', () => {
  it('are all in the demo household', () => {
    for (const id of Object.values(PEOPLE)) expect(fs.existsSync(path.join(dirs.dataDir, 'users', id, 'profile.yml')), id).toBe(true);
  });
});

describe('Life', () => {
  const base = () => ({ basePath: path.join(dirs.dataDir, 'users') });

  it('loads plans with goals that move and check-ins across the season', () => {
    for (const username of [OWNER, RIDER]) {
      const plan = new YamlLifePlanStore(base()).load(username);
      expect(plan.purpose.statement).toBeTruthy();
      expect(plan.values.length).toBeGreaterThanOrEqual(4);
      expect(plan.goals.some((goal) => goal.state === 'achieved')).toBe(true);
      const progress = plan.goals.filter((goal) => goal.state === 'committed').map(calculateGoalProgress);
      expect(progress.every((value) => value > 0 && value < 1)).toBe(true);
      const records = new YamlCeremonyRecordStore(base());
      expect(records.getRecords(username, 'unit_intention').length).toBeGreaterThan(40);
      expect(records.getRecords(username, 'cycle_retro').length).toBeGreaterThanOrEqual(12);
    }
  });

  it('measures where time went from the lifelog', () => {
    const history = new YamlLifeplanMetricsStore(base()).getHistory(OWNER);
    expect(history).toHaveLength(12);
    expect(history.filter((row) => Number.isFinite(row.correlation)).length).toBeGreaterThan(5);
    for (const row of history) for (const share of Object.values(row.allocation)) expect(share).toBeGreaterThan(0);
  });

  it('holds reviews in each stage for their owner', () => {
    const reviews = new YamlReviewStore({ ...base(), ownerKey: OWNER }).list();
    expect(reviews.map((doc) => followUpStatus(doc, TODAY).state).sort()).toEqual(['complete', 'due', 'none']);
    expect(reviews.every((doc) => doc.materials.length > 3)).toBe(true);
  });
});

it('the lifelog aggregator reads each kind of entry', async () => {
  const aggregator = createHarvestedLifelogAggregator({ dataService: data, logger, userTimezone: () => ZONE });
  const { days } = await aggregator.aggregateRange(OWNER, '2026-09-24', TODAY);
  const kinds = new Set(Object.values(days).flatMap((day) => Object.keys(day.sources)));
  for (const kind of ['calendar', 'todoist', 'lastfm', 'checkins', 'gmail', 'shopping']) expect(kinds, kind).toContain(kind);
});

it('gratitude spans the season, with the youngest thankful most often', async () => {
  const store = new YamlGratitudeDatastore({ dataService: data, logger });
  const picks = await store.getSelections(null, 'gratitude');
  expect(picks.length).toBeGreaterThan(100);
  expect(picks.at(-1).datetime < '2026-10-05').toBe(true);
  const tally = (id) => picks.filter((row) => row.userId === id).length;
  expect(tally(LITTLE)).toBeGreaterThan(tally(OWNER));
  expect((await store.getOptions(null, 'gratitude')).length).toBeGreaterThan(5);
  expect((await store.getSelections(null, 'hopes')).length).toBeGreaterThan(5);
});

it('the weekly review opens without a photo service', async () => {
  const v1Routers = {};
  await installWeeklyReview({
    configService: configService(), dataService: data, immichConfig: null, sharedAiGateway: null, rootLogger: logger, householdId: 'default',
    dataBasePath: dirs.dataDir, mediaBasePath: dirs.mediaDir, fitnessServices: null, v1Routers,
  });
  const app = express().use(v1Routers['weekly-review']);
  const { body, status } = await request(app).get('/bootstrap');
  expect(status).toBe(200);
  expect(body.days).toHaveLength(8);
  expect(body.days.flatMap((day) => day.calendar).length).toBeGreaterThan(4);
  // The talk on Sunday, December 20 is filed under the window that began on the 13th.
  const recorded = await request(app).get('/bootstrap').query({ week: '2026-12-13' });
  expect(recorded.body.recording.exists).toBe(true);
});

describe('Notes', () => {
  const appFor = (sub) => {
    const app = express();
    app.use((req, _res, next) => { if (sub) req.user = { sub }; next(); });
    app.use(createNotesRouter({ adapter: null, owner: null, missing: ['owner'], personalNotes: createPersonalNotes({ dataService: data }) }));
    return app;
  };

  it('serves each signed-in person their own notes', async () => {
    const { body } = await request(appFor(DETECTIVE)).get('/');
    expect(body.notes.length).toBeGreaterThan(5);
    const books = (await request(appFor(DETECTIVE)).get('/notebooks')).body.notebooks.map((book) => book.id);
    expect(body.notes.every((note) => books.includes(note.parent_id))).toBe(true);
    expect((await request(appFor(DETECTIVE)).get(`/${body.notes[0].id}`)).body.body.length).toBeGreaterThan(20);
    expect((await request(appFor(DETECTIVE)).get('/').query({ q: 'honey tin' })).body.notes.length).toBeGreaterThan(0);
    const other = (await request(appFor(OWNER)).get('/')).body.notes.map((note) => note.id);
    expect(other).not.toContain(body.notes[0].id);
    // The demo's words name nobody, so renaming a person never leaves a stale name behind.
    const text = JSON.stringify(body.notes).toLowerCase();
    for (const { id } of users) expect(text).not.toContain(id);
  });

  it('still asks for sign-in, and says when there are no notes', async () => {
    expect((await request(appFor(null)).get('/')).status).toBe(401);
    expect((await request(appFor(LITTLE)).get('/')).status).toBe(503);
  });
});

it('triage serves a queue and a log to the signed-in owner', async () => {
  const runtime = createTriageRuntime({
    configuration: () => data.household.read('triage/config'), defaultUsername: OWNER, isKnownUser: (id) => users.some((user) => user.id === id),
    dataService: data, ownerName: () => 'x', logger,
  });
  const app = express();
  app.use((req, _res, next) => { if (req.headers.signedin) req.user = { sub: OWNER, sid: 'session' }; next(); }, runtime.router);
  const summary = await request(app).get('/summary');
  expect(summary.body).toMatchObject({ enrolled: true, open: { unsure: 1, reply: 2, todo: 2 }, draftsReady: 2 });
  expect((await request(app).get('/session')).status).toBe(401);
  const session = await request(app).get('/session').set('signedin', '1');
  expect(session.body.cards.length).toBeGreaterThanOrEqual(5);
  expect((await request(app).get('/log').set('signedin', '1')).body.entries).toHaveLength(6);
});

describe('Feed', () => {
  it('shows headlines from four papers, with stories two papers share', async () => {
    const { headlineService } = createFeedServices({ dataService: data, configService: configService(), logger });
    const page = await headlineService.getAllHeadlines(OWNER, 'mainstream');
    expect(page.configWarnings).toEqual([]);
    for (const source of Object.values(page.sources)) expect(source.items.length).toBeGreaterThan(3);
    expect(page.briefing.filter((story) => story.sourceCount > 1).length).toBe(ARTICLES.filter((article) => article.also).length);
  });

  it('opens every article from the saved text without the network', async () => {
    const webContentGateway = { extractReadableContent: vi.fn() };
    const content = new FeedContentService({ webContentGateway, savedArticles: new YamlSavedArticleStore({ dataService: data }), logger });
    const { headlineService } = createFeedServices({ dataService: data, configService: configService(), logger });
    const page = await headlineService.getAllHeadlines(OWNER, 'mainstream');
    for (const item of Object.values(page.sources).flatMap((source) => source.items)) {
      const article = await content.extractReadableContent(item.link);
      expect(article.title).toBe(item.title);
      expect(article.wordCount).toBeGreaterThan(50);
    }
    expect(webContentGateway.extractReadableContent).not.toHaveBeenCalled();
    await content.extractReadableContent('https://elsewhere.example/');
    expect(webContentGateway.extractReadableContent).toHaveBeenCalledOnce();
  });

  it('fills the scroll from files, weeks after seeding too', async () => {
    const { headlineService, feedConfigRepository } = createFeedServices({ dataService: data, configService: configService(), logger });
    const queries = new YamlFeedQueryRepository({ dataService: data, configService: configService(), logger });
    const pool = new FeedPoolManager({
      queryConfigs: [], scheduler: new NodeApplicationScheduler(), loadUserQueries: (username) => queries.loadUserQueries(username), logger,
      sourceAdapters: [
        new HeadlineFeedAdapter({ headlineService, logger }),
        new TodoistFeedAdapter({ loadCurrentTasks: (username) => data.user.read('current/todoist', username), logger }),
        new GoodreadsFeedAdapter({ loadLifelog: (username, file) => data.user.read(`lifelog/${file}`, username), logger, httpClient: {} }),
        new GratitudeFeedAdapter({ readSelectionQuotes: () => data.household.read('gratitude/selections.gratitude.yml'), logger }),
      ],
    });
    vi.setSystemTime(new Date('2027-01-10T17:00:00Z'));
    const items = await pool.getPool(OWNER, new ScrollConfigLoader({ configRepository: feedConfigRepository }).load(OWNER));
    vi.setSystemTime(new Date('2026-12-22T17:00:00Z'));
    expect(new Set(items.map((item) => item.source))).toEqual(new Set(['headlines', 'tasks', 'goodreads', 'gratitude']));
    expect(items.filter((item) => item.source === 'headlines').length).toBeGreaterThan(15);
  });
});

it('the newspaper has two weeks of editions with pictures of the page', async () => {
  const service = new EditionService({
    configProjection: { reporter: (id) => data.household.read('newsreporter/config')[id], timezone: () => ZONE },
    store: new YamlEditionDatastore({ dataService: data, mediaDir: dirs.mediaDir, logger }), gatherer: {}, renderer: {}, logger,
  });
  const editions = await service.listEditions(PAPER);
  expect(editions).toHaveLength(14);
  expect(editions[0]).toMatchObject({ date: TODAY, status: 'composed' });
  expect(editions.every((edition) => edition.leadHeadline)).toBe(true);
  expect((await service.getImage(PAPER, TODAY)).length).toBeGreaterThan(5000);
});

describe('running it', () => {
  it('writes nothing on a dry run and counts the same', async () => {
    const fresh = render();
    const before = snapshot(fresh.dataDir);
    expect(await seedAt(fresh, TODAY, { dryRun: true })).toEqual(counts);
    expect(snapshot(fresh.dataDir)).toEqual(before);
    expect(fs.existsSync(fresh.mediaDir)).toBe(false);
  });

  it('gives identical files twice, then moves forward and keeps what people wrote', async () => {
    const other = render();
    await seedAt(other);
    const first = snapshot(other.dataDir);
    await seedAt(other);
    const second = snapshot(other.dataDir);
    expect(Object.keys(second).filter((name) => second[name] !== first[name])).toEqual([]);

    const own = openData(other.dataDir, OWNER);
    const calendar = own.user.read('lifelog/calendar', OWNER);
    calendar['2026-12-01'] = [...(calendar['2026-12-01'] ?? []), { id: 'mine', summary: 'Mine', time: '9:00 AM' }];
    own.user.write('lifelog/calendar', calendar, OWNER);
    const plans = new YamlLifePlanStore({ basePath: path.join(other.dataDir, 'users') });
    const plan = plans.load(OWNER);
    plans.save(OWNER, { ...plan, goals: [...plan.goals, { id: 'mine', name: 'Mine', state: 'dream' }] });

    await seedAt(other, '2027-01-05');
    const later = own.user.read('lifelog/calendar', OWNER);
    expect(later['2026-12-01'].filter((row) => row.id === 'mine')).toHaveLength(1);
    const ids = Object.values(later).flat().map((row) => row.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(Object.keys(later).at(-1) > TODAY).toBe(true);
    expect(plans.load(OWNER).goals.filter((goal) => goal.id === 'mine')).toHaveLength(1);
    const past = '2026-12-10';
    const generated = (days) => (days[past] ?? []).filter((row) => row.id !== 'mine');
    expect(generated(later)).toEqual(generated(calendar));
    const gratitude = own.household.read('gratitude/selections.gratitude.yml').map((row) => row.id);
    expect(new Set(gratitude).size).toBe(gratitude.length);
  }, 60000);
});
