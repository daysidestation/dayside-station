/** The household apps' demo data, read back through each app's own readers. */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import express from 'express';
import request from 'supertest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const TODAY = '2026-12-22';
const TIME_ZONE = 'America/New_York';
/** An hour of the day in the household's zone (Eastern winter time). */
const at = (day, hour) => new Date(Date.parse(`${day}T00:00:00Z`) + (hour + 5) * 3_600_000);
const logger = { debug() {}, info() {}, warn() {}, error() {}, child: () => logger };

const home = vi.hoisted(() => ({ root: null }));
vi.mock('../../../__backend/src/5_composition/runtimePersistence.mjs', async () => {
  const { readFileSync, existsSync } = await import('node:fs');
  const { load } = await import('js-yaml');
  const read = (name) => (existsSync(`${home.root}/household/${name}.yml`) ? load(readFileSync(`${home.root}/household/${name}.yml`, 'utf8')) : null);
  return { dataService: { household: { read } } };
});

// Loaded here, not inside a test: this import alone can outlast one test's time limit on a busy machine.
const { createHomeDashboardApiRouter } = await import('../../../__app_modules/household/home/server/composition/homeApi.mjs');
const { seedHousehold } = await import('../../../tools/config/demo/household.mjs');
const { PEOPLE } = await import('../../../tools/config/demo/household/people.mjs');

const load = (file) => yaml.load(fs.readFileSync(file, 'utf8'));
let work;
const options = (name, extra = {}) => {
  const dataDir = path.join(work, name, 'data');
  const ids = load(path.join(dataDir, 'household/household.yml')).users;
  return {
    dataDir, mediaDir: path.join(work, name, 'media'), today: TODAY, seed: 'test', timeZone: TIME_ZONE,
    users: ids.map((id) => ({ id, name: load(path.join(dataDir, 'users', id, 'profile.yml')).display_name })), ...extra,
  };
};
function render(name) {
  fs.mkdirSync(path.join(work, name), { recursive: true });
  const values = path.join(work, 'demo.values');
  fs.writeFileSync(values, `HOUSEHOLD_NAME=The Oyl House\nTIMEZONE=${TIME_ZONE}\nPUBLIC_HOST=dayside.example.com\nLAN_HOST=192.0.2.20:3111\n`);
  const run = spawnSync('bash', [path.join(ROOT, 'tools/config/render-examples.sh'), path.join(ROOT, '__docs/configuration/demo/data'), path.join(work, name, 'data'), values], { encoding: 'utf8' });
  expect(run.stderr).toBe('');
}
/** Every file under a folder, by relative path. */
function snapshot(dir) {
  return Object.fromEntries(fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => {
    const file = path.join(entry.parentPath, entry.name);
    return [path.relative(dir, file), fs.readFileSync(file, 'base64')];
  }));
}
function configServiceFor(name) {
  const { dataDir, users } = options(name);
  const household = (relative = '') => path.join(dataDir, 'household', relative);
  const appFiles = { economy: 'economy/config', vehicles: 'automotive/vehicles', art: 'art/config', agenda: 'agendas/config' };
  return {
    getDataDir: () => dataDir, getHouseholdPath: household, getDefaultHouseholdId: () => 'default', getHouseholdTimezone: () => TIME_ZONE,
    getHouseholdAppConfig: (_id, app) => (fs.existsSync(household(`${appFiles[app]}.yml`)) ? load(household(`${appFiles[app]}.yml`)) : null),
    getHouseholdAppConfigPath: (_id, app) => household(`${appFiles[app]}.yml`),
    getUserProfile: (id) => (users.some((user) => user.id === id) ? load(path.join(dataDir, 'users', id, 'profile.yml')) : null),
    getHouseholdUsers: () => users.map((user) => user.id),
  };
}
const appOf = (router) => express().use(express.json()).use(router);

beforeAll(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'demo-household-'));
  vi.useFakeTimers({ now: at(TODAY, 21), toFake: ['Date'] });
  render('main');
  home.root = options('main').dataDir;
  await seedHousehold(options('main'));
}, 240_000);
afterAll(() => {
  vi.useRealTimers();
  fs.rmSync(work, { recursive: true, force: true });
});

describe('the demo household apps', () => {
  it('Home shows rooms and a day of readings without Home Assistant', async () => {
    const app = appOf(createHomeDashboardApiRouter({ haGateway: null, configService: configServiceFor('main'), logger }));
    const { body } = await request(app).get('/entities');
    expect(body.connected).toBe(false);
    expect(body.rooms.length).toBeGreaterThanOrEqual(5);
    expect(body.entities.length).toBeGreaterThanOrEqual(15);
    expect(body.summary.power.wholeHouse).toMatchObject({ entityId: 'sensor.house_power' });
    expect(Number(body.entities.find((entity) => entity.id === 'sensor.house_power').state)).toBeGreaterThan(100);
    expect(body.summary.lowBattery).toHaveLength(1);
    const timeline = await request(app).get('/timeline?range=week');
    expect(timeline.status).toBe(200);
    expect(timeline.body.lanes.map((lane) => lane.id)).toEqual(['power', 'kitchen', 'front-door', 'television']);
    expect(timeline.body.lanes.every((lane) => lane.days.every((day) => day.hasData))).toBe(true);
  });

  it('Auto lists two vehicles with drives, fuel, service and papers', async () => {
    const { createAutomotiveApi } = await import('../../../__app_modules/household/auto/server/composition/automotiveApi.mjs');
    const configService = configServiceFor('main');
    const { router } = createAutomotiveApi({ configService, vehiclesConfig: configService.getHouseholdAppConfig(null, 'vehicles'), logger });
    const app = appOf(router);
    const garage = (await request(app).get('/vehicles')).body;
    expect((garage.vehicles ?? garage).map((vehicle) => vehicle.label)).toEqual(['The Dry Dock', 'The Picnic Wagon']);
    for (const id of ['harbor-truck', 'picnic-wagon']) {
      const overview = (await request(app).get(`/vehicles/${id}`)).body;
      expect(overview.odometer).toMatchObject({ source: 'pid_a6', confidence: 'exact' });
      expect(overview.trip_count).toBeGreaterThan(20);
      expect(overview.fuel.average_mpg ?? overview.fuel).toBeTruthy();
      expect(overview.counts).toMatchObject({ documents: 3 });
      const drives = (await request(app).get(`/vehicles/${id}/journeys`)).body;
      expect(drives.journeys.length).toBeGreaterThan(10);
      expect(drives.journeys.every((journey) => journey.origin?.label && journey.destination?.label)).toBe(true);
      const file = await request(app).get(`/vehicles/${id}/documents/demo-registration/file`);
      expect(file.headers['content-type']).toContain('application/pdf');
    }
    const fuel = (await request(app).get('/vehicles/harbor-truck/fuel')).body;
    expect(fuel.logs.length).toBeGreaterThan(0);
    expect(fuel.detected.length).toBeGreaterThan(0); // one fill-up is left for a person to log
  });

  it('Auto has enough fill-ups for fuel economy', async () => {
    const { YamlVehicleRecordDatastore } = await import('../../../__app_modules/household/auto/server/adapters/persistence/YamlVehicleRecordDatastore.mjs');
    const records = new YamlVehicleRecordDatastore({ recordsRoot: path.join(options('main').dataDir, 'household/automotive'), logger });
    for (const id of ['harbor-truck', 'picnic-wagon']) expect((await records.listFuelLogs(id)).length).toBeGreaterThanOrEqual(2);
  });

  it('the bank has balances, history, a store, savings and a shared pool', async () => {
    const { createEconomyApi } = await import('../../../__app_modules/money/economy/server/composition/economyApi.mjs');
    const configService = configServiceFor('main');
    const economy = createEconomyApi({ configService, logger, timezone: TIME_ZONE, processTimezone: null });
    economy.market.bind({ userService: { getProfile: configService.getUserProfile }, listUsers: configService.getHouseholdUsers });
    economy.market.bindAdmin({ earnRules: economy.earnRulesService });
    expect(economy.market.getConfig()).toMatchObject({ valid: true });
    expect(economy.market.ledger.integrity()).toEqual([]);
    const saver = await economy.market.bank.forPerson(PEOPLE.saver);
    const giver = await economy.market.bank.forPerson(PEOPLE.giver);
    expect(saver.pools).toHaveLength(1);
    expect(giver.balances.gold).toBeGreaterThan(0);
    expect(giver.history.length).toBeGreaterThan(30);
    expect(giver.history.some((row) => row.text.includes('Gift to'))).toBe(true);
    expect(giver.catalogue.map((offer) => offer.offer)).toContain('game-time-20');
    const approvers = new Set(economy.market.ledger.transactions().filter((txn) => txn.authorized_by.kind === 'parent').map((txn) => txn.authorized_by.person));
    expect([...approvers].sort()).toEqual([PEOPLE.keeper, PEOPLE.rider].sort());
    expect((await economy.earnRulesService.get()).rules.length).toBeGreaterThanOrEqual(4);

    const corrections = economy.market.corrections.list();
    expect(corrections.length).toBeGreaterThanOrEqual(4);
    expect(new Set(corrections.map((batch) => batch.status))).toEqual(new Set(['applied', 'undone']));
    expect(corrections.every((batch) => batch.actor === PEOPLE.keeper && batch.reason)).toBe(true);
  });

  it('the agendas show past meetings and the coming turn-takers', async () => {
    const { createSeriesRuntime, fakeDirectory } = await import('../../../__app_modules/household/agenda/server/testing/seriesRuntime.mjs');
    const { dataDir, users } = options('main');
    const { service } = createSeriesRuntime({ dir: path.join(dataDir, 'household'), directory: fakeDirectory(users.map((user) => `user:${user.id}`)) });
    for (const seriesId of ['family-night', 'saturday-jobs', 'lantern-camp-awards']) {
      const table = await service.table({ householdId: 'default', seriesId });
      expect(JSON.stringify(table)).toContain('app:family-selector/');
      expect(table.columns.length).toBeGreaterThan(4);
    }
    const jobs = await service.table({ householdId: 'default', seriesId: 'saturday-jobs', from: '2026-12-26', count: 1 });
    // The coming Saturday gives each job to somebody different.
    const people = new Set(JSON.stringify(jobs).match(/app:family-selector\/[a-z-]+/g));
    expect(people.size).toBe(3);
  });

  it('the awards evening opens a picture, films, a song, a poem, the week and a game that the demo has', async () => {
    const { createSeriesRuntime, fakeDirectory } = await import('../../../__app_modules/household/agenda/server/testing/seriesRuntime.mjs');
    const { readContent } = await import('../../../tools/config/demo/content.mjs');
    const { dataDir, users } = options('main');
    const { service } = createSeriesRuntime({ dir: path.join(dataDir, 'household'), directory: fakeDirectory(users.map((user) => `user:${user.id}`)) });
    const evening = JSON.stringify(await service.table({ householdId: 'default', seriesId: 'lantern-camp-awards' }));
    const targets = readContent('household/agendas').find((plan) => plan.id === 'lantern-camp-awards')
      .sections.flatMap((section) => section.items).flatMap((item) => item.target ?? []);
    expect(targets).toHaveLength(7);
    for (const target of targets) expect(evening).toContain(target);

    // A film marked "Open" would look for an app of that name.
    const { items } = load(path.join(dataDir, 'household/agendas/lantern-camp-awards.yml'));
    expect(Object.fromEntries(items.map((item) => [item.id, item.action]))).toEqual({
      welcome: 'Display', lakeside: 'Play', host: 'Open', song: 'Play', reading: 'Play', week: 'Open', ribbons: 'Open', 'lights-out': 'Play',
    });

    const songs = readContent('media/songs').flatMap((set) => set.songs.map((song) => `singalong:${set.id}/${song.number}`));
    const poems = readContent('media/poems').flatMap((set) => set.poems.map((poem) => `readalong:poetry/${set.id}/${poem.file}`));
    const films = readContent('media/films').map((film) => `files:${film.file}`);
    const { presets } = load(path.join(dataDir, 'household/art/artmode.yml'));
    for (const target of targets.filter((each) => !each.startsWith('app:'))) {
      if (target.startsWith('art:')) expect(Object.keys(presets)).toContain(target.slice(4));
      else expect([...songs, ...poems, ...films]).toContain(target);
    }
  });

  it('the picture shows resolve to drawn pictures with titles', async () => {
    const { createArtContentRuntime } = await import('../../../__app_modules/media/art/server/composition/installed-runtime.mjs');
    const { mediaDir } = options('main');
    const { artService, artAdapter } = await createArtContentRuntime({ configService: configServiceFor('main'), imgBasePath: path.join(mediaDir, 'img'), rootLogger: logger });
    expect(await artService.getPreset('seaside')).toMatchObject({ kind: 'found' });
    const seaside = await artService.selectFeatured({ collection: 'by-the-sea' });
    expect(seaside.panels[0].meta.title).toBeTruthy();
    expect(seaside.panels[0].color).toBeTruthy(); // the image itself was decoded
    expect(await artAdapter.getThumbnailUrl('fresh-air')).toMatch(/^\/media\/img\/art\/classic\/demo-/);
  });

  it('each parent has a phone scanner and requests were logged', async () => {
    const { PhoneScanIngress } = await import('../../../__backend/src/3_applications/hardware/PhoneScanIngress.mjs');
    const { YamlDoNowDatastore } = await import('../../../__app_modules/household/donow/server/adapters/persistence/YamlDoNowDatastore.mjs');
    const { dataDir } = options('main');
    const { devices } = load(path.join(dataDir, 'household/hardware/devices.yml'));
    const ingress = new PhoneScanIngress({ devices: () => devices, publisher: { publishScan() {} }, logger });
    for (const parent of [PEOPLE.keeper, PEOPLE.rider]) expect(ingress.scannerFor(parent)).toMatchObject({ routes: ['content', 'nutribot'] });
    const store = new YamlDoNowDatastore({ configService: configServiceFor('main'), logger });
    expect((await store.listDispatches({ dayStamp: '2026-12-21' })).length).toBeGreaterThan(0);
  });
});

describe('running the household seeder through the day', () => {
  const household = (name, relative) => path.join(options(name).dataDir, 'household', relative);
  const journal = (name) => {
    const dir = household(name, 'apps/economy/market/journal');
    return fs.readdirSync(dir).sort().flatMap((file) => load(path.join(dir, file)));
  };
  const drives = (name, day) => {
    const file = household(name, `automotive/log/picnic-wagon/${day}.yml`);
    return fs.existsSync(file) ? load(file) : [];
  };
  /** The newest moment any app has on record. */
  const newest = (name) => [
    ...journal(name).map((txn) => txn.at),
    ...[TODAY, '2026-12-23', '2026-12-24'].flatMap((day) => drives(name, day)).map((row) => row.ts),
    ...load(household(name, 'home/saved-readings.yml')).entities.flatMap((entity) => entity.history.map(([time]) => time)),
  ].map((time) => Date.parse(time)).reduce((latest, time) => Math.max(latest, time));
  const run = (name, day, hour) => seedHousehold(options(name, { today: day, now: at(day, hour) }));

  it('writes nothing on a dry run', async () => {
    render('dry');
    const before = snapshot(path.join(work, 'dry'));
    const counts = await seedHousehold(options('dry', { dryRun: true }));
    expect(counts.auto.trips).toBeGreaterThan(80);
    expect(snapshot(path.join(work, 'dry'))).toEqual(before);
  });

  it('stops at the hour it runs, and three runs in a day equal one evening run', async () => {
    render('hours');
    await run('hours', TODAY, 7);
    expect(newest('hours')).toBeLessThanOrEqual(at(TODAY, 7).getTime());
    expect(drives('hours', TODAY)).toEqual([]);
    const morning = journal('hours').length;
    await run('hours', TODAY, 13);
    expect(newest('hours')).toBeLessThanOrEqual(at(TODAY, 13).getTime());
    expect(newest('hours')).toBeGreaterThan(at(TODAY, 12).getTime());
    expect(drives('hours', TODAY).length).toBeGreaterThan(0);
    await run('hours', TODAY, 21);
    expect(journal('hours').length).toBeGreaterThan(morning);
    const hours = snapshot(path.join(work, 'hours'));
    const once = snapshot(path.join(work, 'main')); // written by one run at nine in the evening
    expect(Object.keys(hours).filter((name) => hours[name] !== once[name])).toEqual([]);
    // The art screen itself remembers what it showed in the tests above.
    expect(Object.keys(once).filter((name) => !(name in hours))).toEqual(['data/household/media/memory/art.yml']);
    await run('hours', TODAY, 21);
    expect(snapshot(path.join(work, 'hours'))).toEqual(hours);
  }, 240_000);

  it('never touches the journal file a running server is writing, and fills it in once that day is over', async () => {
    render('live');
    const shard = (day) => household('live', `apps/economy/market/journal/${day}.yml`); // one file per UTC day
    const whileRunning = (day, hour) => seedHousehold(options('live', { today: day, now: at(day, hour), serverRunning: true }));
    await run('live', '2026-12-26', 10); // a Saturday
    const before = fs.readFileSync(shard('2026-12-26'), 'utf8');
    const jobs = () => fs.readFileSync(household('live', 'apps/economy/market/state/approvals.yml'), 'utf8');
    const jobsBefore = jobs();
    await whileRunning('2026-12-26', 21); // seven in the evening, when the presents are given, is already the next UTC day
    expect(fs.readFileSync(shard('2026-12-26'), 'utf8')).toBe(before);
    expect(fs.existsSync(shard('2026-12-27'))).toBe(false);
    await whileRunning('2026-12-28', 10);
    expect(load(shard('2026-12-27')).map(({ type }) => type)).toContain('transfer');
    expect(fs.existsSync(shard('2026-12-28'))).toBe(false);
    expect(jobs()).toBe(jobsBefore); // the server's own while it runs
  }, 120_000);

  it('two days later fills the days between and leaves a visitor\'s changes alone', async () => {
    const edit = (relative, change) => {
      const file = household('hours', relative);
      fs.writeFileSync(file, yaml.dump(change(load(file))));
    };
    let removed;
    edit('automotive/picnic-wagon/service.yml', (rows) => {
      removed = rows[0].id;
      return [...rows.slice(1), { id: 'mine', date: '2026-12-01', type: 'other', notes: 'Mine' }];
    });
    edit('automotive/picnic-wagon/vehicle.yml', (vehicle) => ({ ...vehicle, label: 'My wagon' }));
    edit('agendas/family-night.yml', (series) => ({ ...series, title: 'Our night' }));
    edit('agendas/family-night/20261228.yml', (meeting) => ({ ...meeting, version: 2, note: 'Bring socks' }));
    const before = journal('hours');
    await run('hours', '2026-12-24', 13);
    const after = journal('hours');
    expect(newest('hours')).toBeLessThanOrEqual(at('2026-12-24', 13).getTime());
    expect(after.slice(0, before.length)).toEqual(before);
    expect(after.some((txn) => txn.id.includes('-2026-12-23-'))).toBe(true);
    expect(new Set(after.map((txn) => txn.id)).size).toBe(after.length);
    expect(drives('hours', '2026-12-23').length).toBeGreaterThan(0);
    const services = load(household('hours', 'automotive/picnic-wagon/service.yml')).map((row) => row.id);
    expect(services).toContain('mine');
    expect(services).not.toContain(removed);
    expect(load(household('hours', 'automotive/picnic-wagon/vehicle.yml')).label).toBe('My wagon');
    expect(load(household('hours', 'agendas/family-night.yml')).title).toBe('Our night');

    await run('hours', '2026-12-29', 13);
    expect(load(household('hours', 'agendas/family-night/20261228.yml'))).toMatchObject({ note: 'Bring socks' });
    expect(load(household('hours', 'agendas/saturday-jobs/20261226.yml')).status).toBe('held');
  }, 240_000);
});
