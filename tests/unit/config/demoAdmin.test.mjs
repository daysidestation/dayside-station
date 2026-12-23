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
import { seedMedia } from '../../../tools/config/demo/media.mjs';
import { seedScreens } from '../../../tools/config/demo/screens.mjs';
import { createAdminRouter } from '../../../__backend/src/4_api/v1/routers/admin/index.mjs';
import { AdminNotificationOperations } from '../../../__backend/src/3_applications/admin/AdminNotificationOperations.mjs';
import { AppsConfigService } from '../../../__backend/src/3_applications/admin/AppsConfigService.mjs';
import { HouseholdAdminService } from '../../../__backend/src/3_applications/admin/HouseholdAdminService.mjs';
import { IntegrationsQueryService } from '../../../__backend/src/3_applications/admin/IntegrationsQueryService.mjs';
import { SchedulerAdminService } from '../../../__backend/src/3_applications/admin/SchedulerAdminService.mjs';
import { YamlConfigFileService } from '../../../__backend/src/3_applications/admin/YamlConfigFileService.mjs';
import { NotificationConfigService } from '../../../__backend/src/3_applications/notification/NotificationConfigService.mjs';
import { YamlAdminConfigStore } from '../../../__backend/src/1_adapters/persistence/yaml/YamlAdminConfigStore.mjs';
import { YamlNotificationLedgerStore } from '../../../__backend/src/1_adapters/persistence/yaml/YamlNotificationLedgerStore.mjs';
import { createAppSetup } from '../../../__backend/src/5_composition/appSetup.mjs';
import { CONNECTABLE_SERVICES } from '../../../__backend/src/5_composition/serviceConnections.mjs';
import { createArtAdminService } from '../../../__app_modules/media/art/server/composition/admin-runtime.mjs';
import { ListManagementService } from '../../../__capabilities/content-catalog/server/application/services/ListManagementService.mjs';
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
    adminNotificationOperations: new AdminNotificationOperations({ configuration: notifications, ledger: new YamlNotificationLedgerStore({ dataPath: home.dataDir }) }),
    adminArtService: createArtAdminService({ mediaBasePath: home.mediaDir, configService, adminApiLogger: logger }), adminImageService: { store() {} }, logger,
  }));
}, 120_000);
afterAll(() => home?.dispose());

describe('Admin on the demo household', () => {
  it('lists the seven people, each with a profile to open', async () => {
    const { members } = await get('/household');
    expect(members.map((member) => member.username).sort()).toEqual(['dorothy', 'mickey', 'olive', 'popeye', 'robin-hood', 'sherlock', 'winnie']);
    for (const { username } of members) await get(`/household/members/${username}`);
  });

  it('lists devices, app setup and connectable services', async () => {
    const { devices } = await get('/household/devices');
    expect(devices.length).toBeGreaterThan(0);
    for (const { id } of devices) await get(`/household/devices/${id}`);
    expect((await get('/setup')).apps.length).toBeGreaterThan(3);
    expect((await get('/integrations')).integrations.map((item) => item.provider)).toEqual(expect.arrayContaining(['immich', 'plex']));
  });

  it('answers the scheduler with an empty list, because the demo runs no jobs', async () => {
    expect(await get('/scheduler/jobs')).toEqual([]);
  });

  it('lists the household menus, watchlists and programs, and opens each one', async () => {
    for (const type of ['menus', 'watchlists', 'programs']) {
      const { lists } = await get(`/content/lists/${type}`);
      expect(lists.length, type).toBeGreaterThan(0);
      for (const { name } of lists) await get(`/content/lists/${type}/${name}`);
    }
  });

  it('opens every settings file it lists', async () => {
    const { files } = await get('/config/files');
    expect(files.length).toBeGreaterThan(10);
    for (const file of files.filter((entry) => !entry.masked)) await get(`/config/files/${file.path}`);
  });

  it('has each app settings page\'s file, or a plain 404 that the page words as not set up', async () => {
    for (const file of ['fitness/config', 'finance/config', 'gratitude/config', 'harvest/config', 'media/text-editions']) {
      expect([200, 404], file).toContain((await request(app).get(`/config/files/household/${file}.yml`)).status);
    }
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
