/** Every Admin section's data on the demo household, asked for through the Admin API itself. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import fs from 'node:fs';
import path from 'node:path';
import yaml from 'js-yaml';
import { TIME_ZONE, TODAY, renderDemoHousehold, snapshotTree } from '../../_lib/demoHousehold.mjs';
import { readContent } from '../../../tools/config/demo/content.mjs';
import { seedAdmin } from '../../../tools/config/demo/admin.mjs';
import { LIBRARY, TRACKS } from '../../../tools/config/demo/mediaTexts.mjs';
import { seedMedia } from '../../../tools/config/demo/media.mjs';
import { seedScreens } from '../../../tools/config/demo/screens.mjs';
import { createAdminRouter } from '../../../__backend/src/4_api/v1/routers/admin/index.mjs';
import { AdminNotificationOperations } from '../../../__backend/src/3_applications/admin/AdminNotificationOperations.mjs';
import { AppsConfigService } from '../../../__backend/src/3_applications/admin/AppsConfigService.mjs';
import { HouseholdAdminService } from '../../../__backend/src/3_applications/admin/HouseholdAdminService.mjs';
import { IntegrationsQueryService } from '../../../__backend/src/3_applications/admin/IntegrationsQueryService.mjs';
import { SchedulerService } from '../../../__backend/src/2_domains/scheduling/index.mjs';
import { SchedulerOrchestrator } from '../../../__backend/src/3_applications/scheduling/SchedulerOrchestrator.mjs';
import { SchedulerAdminService } from '../../../__backend/src/3_applications/admin/SchedulerAdminService.mjs';
import { YamlConfigFileService } from '../../../__backend/src/3_applications/admin/YamlConfigFileService.mjs';
import { NotificationConfigService } from '../../../__backend/src/3_applications/notification/NotificationConfigService.mjs';
import { YamlAdminConfigStore } from '../../../__backend/src/1_adapters/persistence/yaml/YamlAdminConfigStore.mjs';
import { YamlNotificationLedgerStore } from '../../../__backend/src/1_adapters/persistence/yaml/YamlNotificationLedgerStore.mjs';
import { createAppSetup } from '../../../__backend/src/5_composition/appSetup.mjs';
import { CONNECTABLE_SERVICES } from '../../../__backend/src/5_composition/serviceConnections.mjs';
import { createArtAdminService } from '../../../__app_modules/media/art/server/composition/admin-runtime.mjs';
import { ListManagementService } from '../../../__capabilities/content-catalog/server/application/services/ListManagementService.mjs';
import { createAdminContentSegmentsRouter } from '../../../__capabilities/content-catalog/server/api/admin/contentSegments.mjs';
import { YamlSurroundSegmentWriter } from '../../../__capabilities/content-catalog/server/adapters/persistence/YamlSurroundSegmentWriter.mjs';
import { YamlJobDatastore } from '../../../__backend/src/1_adapters/scheduling/YamlJobDatastore.mjs';
import { createContentFilterRuntime } from '../../../__app_modules/media/media-library/server/composition/content-filter.mjs';
import { YamlListDatastore } from '../../../__capabilities/content-catalog/server/adapters/persistence/YamlListDatastore.mjs';
import { ListConfigCodec } from '../../../__capabilities/content-catalog/server/adapters/providers/list/ListConfigCodec.mjs';

const logger = { info() {}, warn() {}, error() {}, debug() {}, child() { return this; } };
const LEDGER = 'household/notifications/ledger.yml';
let home;
let app;
const options = (extra = {}) => ({ ...home, today: TODAY, seed: 'test', timeZone: TIME_ZONE, ...extra });
const get = async (url) => {
  const { status, body } = await request(app).get(url);
  expect(status, `${url} ${JSON.stringify(body)}`).toBe(200);
  return body;
};

beforeAll(async () => {
  home = renderDemoHousehold();
  await seedMedia(options({ mediaDir: undefined }));
  await seedScreens(options());
  await seedAdmin(options());
  const content = (tree) => path.join(home.dataDir, 'content', tree);
  const configService = await home.config();
  const configStore = new YamlAdminConfigStore({ dataRoot: home.dataDir, configService });
  const householdAdminService = new HouseholdAdminService({ configStore, logger });
  const notifications = new NotificationConfigService({
    repository: { load: () => configService.getHouseholdAppConfig(null, 'notifications') ?? {}, save() { throw new Error('read only'); } }, logger,
  });
  app = express().use(express.json()).use(createAdminRouter({
    householdContext: { resolve: () => configService.getDefaultHouseholdId() },
    householdAdminService,
    appSetup: createAppSetup({ configService, householdAdminService, logger }),
    yamlConfigFileService: new YamlConfigFileService({ configStore, logger }),
    appsConfigService: new AppsConfigService({ configStore, getHouseholdTimezone: () => TIME_ZONE, logger }),
    schedulerAdminService: new SchedulerAdminService({ configStore, schedulerOrchestrator: null, logger }),
    integrationsQueryService: new IntegrationsQueryService({ configStore, environment: 'docker', connectable: CONNECTABLE_SERVICES, logger }),
    listManagementService: new ListManagementService({ listStore: new YamlListDatastore({ dataDir: home.dataDir, listConfigCodec: ListConfigCodec }), logger }),
    contentSegmentsRouter: createAdminContentSegmentsRouter({
      writer: new YamlSurroundSegmentWriter({ rootDir: content('surround'), libraryDir: content('library'), backupDir: content('surround/_backups/segments') }), logger,
    }),
    adminNotificationOperations: new AdminNotificationOperations({ configuration: notifications, ledger: new YamlNotificationLedgerStore({ dataPath: home.dataDir }) }),
    adminArtService: createArtAdminService({ mediaBasePath: home.mediaDir, configService, adminApiLogger: logger }), adminImageService: { store() {} }, logger,
  }));
}, 120_000);
afterAll(() => home?.dispose());

describe('Admin on the demo household', () => {
  it('lists the seven people, each with a profile to open', async () => {
    const { members } = await get('/household');
    expect(members.map((member) => member.username).sort()).toEqual(['dorothy', 'mickey', 'olive', 'popeye', 'robin', 'sherlock', 'winnie']);
    for (const { username } of members) await get(`/household/members/${username}`);
  });

  it('lists devices, app setup and connectable services', async () => {
    const { devices } = await get('/household/devices');
    expect(devices.length).toBeGreaterThan(0);
    expect(devices.map((device) => device.name)).toEqual(['Living-room TV', "Olive's phone", "Popeye's phone", 'Front door', 'Harbor']);
    for (const { id } of devices) await get(`/household/devices/${id}`);
    expect((await get('/setup')).apps.length).toBeGreaterThan(3);
    expect((await get('/integrations')).integrations.map((item) => item.provider)).toEqual(expect.arrayContaining(['immich', 'plex']));
  });

  it('lists only jobs that are off and stay inside the station, and none has run', async () => {
    const jobs = await get('/scheduler/jobs');
    expect(jobs.map((job) => job.id)).toEqual(['school-stale-sweep']);
    for (const job of jobs) {
      expect(job).toMatchObject({ enabled: false, runtime: null });
      expect(job.module).toBeUndefined();
      await get(`/scheduler/jobs/${job.id}`);
    }
  });

  it('starts no job by itself, a day on or a month on', async () => {
    const jobStore = new YamlJobDatastore({ dataService: { system: { read: (file) => yaml.load(fs.readFileSync(path.join(home.dataDir, 'system', `${file}.yml`), 'utf8')) } }, logger });
    const scheduler = new SchedulerOrchestrator({
      schedulerService: new SchedulerService(), scheduler: { withDeadline() {} }, newExecutionId: () => 'x', jobStore, stateStore: { loadStates: async () => new Map() }, logger, timestampCodec: { format: (date) => date.toISOString() },
    });
    const [job, ...others] = await jobStore.loadJobs();
    expect(others).toEqual([]);
    for (const day of ['2026-12-23', '2027-01-22']) expect(await scheduler.getJobsDueToRun(new Date(`${day}T12:00:00Z`))).toEqual([]);
    // The same job would start if it were on.
    job.enabled = true;
    expect(await scheduler.getJobsDueToRun(new Date('2026-12-23T12:00:00Z'))).toHaveLength(1);
  });

  it('fills the fitness form from the settings the Fitness app reads', async () => {
    const { parsed } = await get('/config/files/household/fitness/config.yml');
    expect(parsed.plex).toBeUndefined();
    expect(parsed.content).toMatchObject({ library: 'video/workouts', voice_memo_prompt_threshold_seconds: 480 });
    expect(parsed.content.nav_items.length).toBeGreaterThan(3);
  });

  it('lists made-up shops the household buys from, with addresses nobody can have', async () => {
    const { parsed: { shopping } } = await get('/config/files/household/harvest/config.yml');
    expect(shopping).toMatchObject({ enabled: true, timezone: TIME_ZONE });
    const bought = new Set(readContent('personal/lifelog').shopping.map((receipt) => receipt.shop));
    expect(shopping.retailers.map((shop) => shop.name).filter((name) => !bought.has(name))).toEqual([]);
    expect(shopping.retailers.length).toBeGreaterThan(2);
    for (const sender of shopping.retailers.flatMap((shop) => shop.senders)) expect(sender).toMatch(/^[a-z-]+\.example$/);
  });

  it('leaves the Buxfer and ClickUp fields empty', async () => {
    const { parsed } = await get('/config/files/household/finance/config.yml');
    expect(Object.values(parsed.buxfer).every((value) => value === null)).toBe(true);
    expect(parsed.clickup.team_id).toBeNull();
  });

  it('lists the household menus, watchlists and programs, and opens each one', async () => {
    for (const type of ['menus', 'watchlists', 'programs']) {
      const { lists } = await get(`/content/lists/${type}`);
      expect(lists.length, type).toBeGreaterThan(3);
      for (const { name } of lists) await get(`/content/lists/${type}/${name}`);
    }
  });

  it('opens every settings file it lists', async () => {
    const { files } = await get('/config/files');
    expect(files.length).toBeGreaterThan(10);
    for (const file of files.filter((entry) => !entry.masked)) await get(`/config/files/${file.path}`);
  });

  it('has each app settings page\'s file, or a plain 404 that the page words as not set up', async () => {
    for (const file of ['fitness/config', 'finance/config', 'gratitude/config', 'harvest/config']) {
      expect([200, 404], file).toContain((await request(app).get(`/config/files/household/${file}.yml`)).status);
    }
  });

  it('opens Text editions with nothing chosen', async () => {
    expect((await get('/config/files/household/media/text-editions.yml')).parsed).toEqual({});
  });

  it('shows the notification hours, the cooldowns and what was sent or held back', async () => {
    expect(await get('/notifications')).toMatchObject({ quiet_hours: { enabled: true, start: '20:30', end: '06:45' }, cooldowns: { default: 60, ceremony: 720 } });
    const { events } = await get('/notifications/ledger?limit=50');
    expect(events.length).toBeGreaterThan(30);
    expect(new Set(events.map((event) => event.username))).toEqual(new Set(['olive', 'popeye']));
    expect(new Set(events.map((event) => event.reason))).toEqual(new Set(['ok', 'cooldown', 'quiet_hours']));
    expect(events.map((event) => event.at)).toEqual(events.map((event) => event.at).sort((a, b) => b - a));
  });
});

describe('the songs in the music box recordings', () => {
  const recordings = async () => (await get('/content/segments/folders')).folders.flatMap(({ folder, recordings: list }) => list.map((entry) => ({ folder, ...entry })));
  const open = ({ folder, file }) => get(`/content/segments/recording?folder=${encodeURIComponent(folder)}&file=${file}`);
  const leaves = (model) => model.root.flatMap((group) => group.children);

  it('lists the three recordings, each of them a track the demo plays', async () => {
    const list = await recordings();
    expect(list.map((entry) => entry.title).sort()).toEqual(TRACKS.map((track) => track.title).sort());
    expect(list.map((entry) => entry.contentId).sort()).toEqual(TRACKS.map((track) => `files:${track.file}`).sort());
    expect(list.every((entry) => entry.readOnly === null && entry.segments === 6)).toBe(true);
    const total = (key) => list.reduce((sum, entry) => sum + entry.confidence[key], 0);
    expect({ verified: total('verified'), derived: total('derived') }).toEqual({ verified: 9, derived: 6 });
  });

  it('times every song inside its recording, in order', async () => {
    for (const entry of await recordings()) {
      const track = TRACKS.find((item) => entry.contentId.endsWith(item.file));
      const seconds = LIBRARY.find((item) => item.id === entry.contentId).seconds;
      const { model } = await open(entry);
      expect(leaves(model).map((song) => song.name)).toEqual([...track.songs, ...track.songs]);
      let end = 0;
      for (const song of leaves(model).filter((item) => item.start !== null)) {
        expect(song.start).toBeGreaterThanOrEqual(end);
        expect(song.end).toBeGreaterThan(song.start);
        end = song.end;
      }
      expect(end).toBeLessThanOrEqual(seconds);
    }
  });

  it('saves an edit, and a later run of the demo keeps it', async () => {
    const entry = (await recordings()).find((item) => item.title === 'Kitchen Waltz');
    const { versions, model } = await open(entry);
    model.root[1].children[0].name = 'Amazing Grace, slower';
    const url = `/content/segments/recording?folder=${encodeURIComponent(entry.folder)}&file=${entry.file}`;
    const saved = await request(app).put(url).send({ versions, model });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    await seedAdmin(options());
    expect(leaves((await open(entry)).model)[3].name).toBe('Amazing Grace, slower');
  });
});

describe('the content filter', () => {
  it('has no films, and says that Plex is not connected', async () => {
    const { router } = await createContentFilterRuntime({ configService: await home.config(), rootLogger: logger, contentRegistry: { get: () => null } });
    const { status, body } = await request(express().use(router)).get('/library?view=active');
    expect(status, JSON.stringify(body)).toBe(200);
    expect(body).toMatchObject({ films: [], meta: { total: 0, plex: false } });
  });
});

describe('the arcade games list', () => {
  it('names one console and the games the demo has played, and offers none to start', async () => {
    const { RetroArchAdapter } = await import('../../../__capabilities/content-catalog/server/adapters/providers/retroarch/RetroArchAdapter.mjs');
    const configService = await home.config();
    const catalog = yaml.load(fs.readFileSync(path.join(home.dataDir, 'household/gaming/retroarch/catalog.yml'), 'utf8'));
    const adapter = new RetroArchAdapter({ config: configService.getHouseholdAppConfig(null, 'games'), catalog, logger });
    const [arcade, ...others] = await adapter.getList('');
    expect(others).toEqual([]);
    expect(arcade).toMatchObject({ id: 'retroarch:homebrew', title: 'Homebrew', metadata: { gameCount: 5 } });
    const games = await adapter.getList('retroarch:homebrew');
    expect(games.map((game) => game.title).sort()).toEqual(Object.values(readContent('games/arcade').titles).map((game) => game.title).sort());
    expect(await adapter.getItem(games[0].id)).toBeNull();
  });
});

describe('the notification record', () => {
  const file = () => path.join(home.dataDir, LEDGER);
  const record = () => yaml.load(fs.readFileSync(file(), 'utf8'));
  // A New York wall-clock time in winter.
  const at = (iso) => ({ today: iso.slice(0, 10), now: new Date(`${iso}-05:00`) });

  it('is untouched by a second run and by a dry run', async () => {
    const before = snapshotTree(home.dataDir);
    const written = fs.statSync(file()).ino;
    expect((await seedAdmin(options())).notifications).toBeGreaterThan(30);
    await seedAdmin(options({ today: '2026-12-29', dryRun: true }));
    expect(snapshotTree(home.dataDir)).toEqual(before);
    expect(fs.statSync(file()).ino).toBe(written);
  });

  it('fills today as the day goes on, and every day up to the next run', async () => {
    fs.writeFileSync(file(), '{}\n');
    const day = '2026-12-21'; // a Monday: morning plan, school digest, a screen request
    const runs = [];
    for (const time of [`${day}T07:00:00`, `${day}T13:00:00`, `${day}T21:00:00`, '2026-12-23T21:00:00']) {
      const clock = at(time);
      await seedAdmin(options(clock));
      const { events } = record();
      expect(Math.max(...events.map((event) => event.at)), time).toBeLessThanOrEqual(clock.now.getTime());
      runs.push(events);
    }
    const on = (events, date) => events.filter((event) => event.dedupeKey.endsWith(date));
    expect(on(runs[0], day)).toEqual([]);
    expect(on(runs[2], day).length).toBeGreaterThan(on(runs[0], day).length);
    for (const [earlier, later] of [[0, 1], [1, 2]]) expect(runs[later]).toEqual(expect.arrayContaining(runs[earlier]));
    expect(on(runs[3], day)).toEqual(expect.arrayContaining(on(runs[2], day)));
    expect(on(runs[3], '2026-12-22').length).toBeGreaterThan(0);
  });

  it('keeps what the station recorded, once', async () => {
    const store = new YamlNotificationLedgerStore({ dataPath: home.dataDir });
    const atMs = Date.parse('2026-12-23T15:00:00Z');
    store.recordSent({ username: 'olive', dedupeKey: 'real-one', category: 'system', atMs });
    await seedAdmin(options({ today: '2026-12-26' }));
    await seedAdmin(options({ today: '2026-12-26' }));
    const { events } = record();
    expect(events.filter((event) => event.dedupeKey === 'real-one')).toHaveLength(1);
    expect(new Set(events.map((event) => event.dedupeKey)).size).toBe(events.length);
    expect(store.getLastSent('olive', 'real-one')).toBe(atMs);
    expect(Math.max(...events.map((event) => event.at))).toBeGreaterThan(atMs);
  });
});
