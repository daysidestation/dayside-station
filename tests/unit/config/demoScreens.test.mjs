import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TIME_ZONE, TODAY, renderDemoHousehold, snapshotTree } from '../../_lib/demoHousehold.mjs';
import { seedMedia } from '../../../tools/config/demo/media.mjs';
import { seedScreens } from '../../../tools/config/demo/screens.mjs';
import { seedFinance } from '../../../tools/config/demo/finance.mjs';
import { seedHealth } from '../../../tools/config/demo/health.mjs';
import { seedPersonal } from '../../../tools/config/demo/personal.mjs';
import { seedArt } from '../../../tools/config/demo/household/art.mjs';
import { DataService } from '../../../__backend/src/1_adapters/persistence/files/DataService.mjs';
import { YamlWeatherDatastore } from '../../../__backend/src/1_adapters/persistence/yaml/YamlWeatherDatastore.mjs';
import { EntropyConfigProjection } from '../../../__backend/src/1_adapters/config/ApplicationConfigProjections.mjs';
import { YamlEntropyReader } from '../../../__backend/src/1_adapters/entropy/YamlEntropyReader.mjs';
import { EntropyService } from '../../../__backend/src/3_applications/entropy/services/EntropyService.mjs';
import { createHomeEvents } from '../../../__app_modules/household/home/server/composition/events.mjs';
import { createLifelogWeightService } from '../../../__app_modules/wellness/health/server/composition/lifelog-weight.mjs';
import { YamlFinanceDatastore } from '../../../__app_modules/money/finance/server/adapters/persistence/YamlFinanceDatastore.mjs';
import { createArtAdapter } from '../../../__app_modules/media/art/server/adapters/ArtAdapter.mjs';
import { createArtScreenPresets } from '../../../__app_modules/media/art/server/composition/screen-presets.mjs';
import { SCREEN_APP_IDS } from '../../../__capabilities/screen-host/portable/appIds.mjs';
import { createContentRegistry } from '../../../__backend/src/5_composition/contentRegistry.mjs';
import { YamlMenuMemoryRepository } from '../../../__backend/src/1_adapters/persistence/yaml/YamlMenuMemoryRepository.mjs';
import { FilesystemScreensRepository } from '../../../__capabilities/screen-host/server/adapters/persistence/FilesystemScreensRepository.mjs';
import { ScreensQueryService } from '../../../__capabilities/screen-host/server/application/ScreensQueryService.mjs';

const WIDGETS = fileURLToPath(new URL('../../../frontend/src/composition/screens/widgets/builtins.js', import.meta.url));
const logger = { info() {}, warn() {}, error() {}, debug() {}, child() { return this; } };
let home;
let service;
let configService;
let dataService;
const IDS = ['gallery', 'kitchen', 'living-room', 'office'];
beforeAll(async () => {
  home = renderDemoHousehold();
  await seedMedia({ ...home, mediaDir: undefined, today: TODAY, seed: 'test', timeZone: TIME_ZONE });
  await seedScreens({ ...home, today: TODAY, seed: 'test', timeZone: TIME_ZONE });
  const shared = { ...home, today: TODAY, seed: 'test', timeZone: TIME_ZONE };
  await seedFinance(shared);
  await seedHealth(shared);
  await seedPersonal(shared);
  await seedArt(shared);
  configService = await home.config();
  dataService = new DataService({ configService });
  service = new ScreensQueryService({ screensRepository: new FilesystemScreensRepository({ householdDir: configService.getHouseholdPath('') }), logger });
}, 180000);
afterAll(() => home?.dispose());

const widgetsIn = (node) => [...(node.widget ? [node] : []), ...(node.children ?? []).flatMap(widgetsIn)];

describe('demo screens', () => {
  it('offers its four screens, each made of known widgets', async () => {
    const { screens } = await service.listScreens();
    expect(screens.map((screen) => screen.id).sort()).toEqual(IDS);
    const known = fs.readFileSync(WIDGETS, 'utf8');
    for (const { id } of screens) {
      const { outcome, screen } = await service.getScreen(id);
      expect(outcome).toBe('found');
      const widgets = widgetsIn(screen.layout);
      expect(widgets.length).toBeGreaterThanOrEqual(3);
      for (const { widget } of widgets) expect(known, widget).toContain(`registry.register('${widget}'`);
    }
  });

  it('fills every menu on them from the household lists', async () => {
    const { registry } = createContentRegistry({ mediaBasePath: home.mediaDir, dataPath: path.join(home.dataDir, 'content'), listDataPath: home.dataDir }, { logger });
    for (const id of ['living-room', 'office', 'kitchen']) {
      const { screen } = await service.getScreen(id);
      const menu = widgetsIn(screen.layout).find((node) => node.widget === 'menu');
      const list = await registry.resolve('menu:x').adapter.getList(`watchlist:${menu.props.source}`);
      expect((list.children ?? list).length, id).toBeGreaterThan(2);
    }
  });

  it('puts every panel to use except the two that need something else', async () => {
    const used = new Set();
    for (const id of IDS) {
      const { screen } = await service.getScreen(id);
      for (const { widget } of widgetsIn(screen.layout)) used.add(widget);
      if (screen.screensaver) used.add(screen.screensaver.widget);
      for (const { response } of Object.values(screen.subscriptions ?? {})) used.add(response.overlay);
    }
    // Whole apps: opened from the living-room menu.
    const { registry } = createContentRegistry({ mediaBasePath: home.mediaDir, dataPath: path.join(home.dataDir, 'content'), listDataPath: home.dataDir }, { logger });
    const menu = JSON.stringify(await registry.resolve('menu:tv').adapter.getList('watchlist:tv'));
    for (const app of ['party-games', 'school', 'weekly-review']) {
      expect(menu, app).toContain(app);
      expect(SCREEN_APP_IDS).toContain(app);
      used.add(app);
    }
    const known = [...fs.readFileSync(WIDGETS, 'utf8').matchAll(/registry\.register\('([^']+)'/g)].map((match) => match[1]);
    // The camera panel opens only when a camera reports something.
    expect(known.filter((name) => !used.has(name))).toEqual(['camera']);
  });

  it('has something for each panel to show', async () => {
    const weather = await new YamlWeatherDatastore({ dataService, configService, logger }).load();
    expect(weather.current.temp).toEqual(expect.any(Number));
    expect(weather.hourly).toHaveLength(240);

    const events = (await createHomeEvents({ configService, dataService, rootLogger: logger })).getUpcomingEvents();
    expect(events.filter((event) => event.start?.slice(0, 10) >= TODAY).length).toBeGreaterThan(2);

    const { data: weights } = createLifelogWeightService({ dataService, configService }).read(null);
    expect(Object.keys(weights).length).toBeGreaterThan(10);

    const finances = new YamlFinanceDatastore({ dataRoot: path.join(home.dataDir, 'household/finances'), configService, dataService, logger }).getCompiledFinances();
    expect(Object.values(finances.budgets).some((budget) => budget.dayToDayBudget?.[TODAY.slice(0, 7)])).toBe(true);

    const reminders = await new EntropyService({
      entropyReader: new YamlEntropyReader({ io: { userLoadFile: (user, file) => dataService.user.read(`lifelog/${file}`, user) }, logger }),
      // Not configService itself: the template's empty system/config/entropy.yml would hide the household's list.
      configProjection: new EntropyConfigProjection({ configService: { getHouseholdAppConfig: (...args) => configService.getHouseholdAppConfig(...args) } }), logger,
    }).getReport(configService.getHeadOfHousehold());
    expect(reminders.items).toHaveLength(6);
    expect(reminders.items.filter((item) => !item.lastUpdate).map((item) => item.id)).toEqual([]);
  });

  it('has pictures behind the screensavers and the picture wall', async () => {
    const householdDir = configService.getHouseholdPath('');
    const enrich = createArtScreenPresets({ screensHouseholdDir: householdDir, screensLogger: logger });
    const art = createArtAdapter({
      imgBasePath: path.join(home.mediaDir, 'img'), householdDir, collections: configService.getHouseholdAppConfig(null, 'art').collections, logger,
    });
    const collections = ['all'];
    for (const id of ['living-room', 'kitchen']) {
      const { screen } = await service.getScreen(id);
      await enrich(screen, id);
      collections.push(screen.screensaver.props.collection);
    }
    for (const collection of collections) expect((await art.selectFeatured({ collection })).panels.length, collection).toBeGreaterThan(0);
  });

  it('reads the weather for the hour it is, and leaves a real reading alone', async () => {
    const store = new YamlWeatherDatastore({ dataService, configService, logger });
    const first = await store.load();
    const run = (day, hour) => seedScreens({ ...home, today: day, now: new Date(`${day}T${hour}:20:00-05:00`), seed: 'test', timeZone: TIME_ZONE });
    const temps = [];
    for (const hour of ['07', '13', '21']) {
      await run(TODAY, hour);
      const { current, hourly, now } = await store.load();
      expect(current.time).toBe(`${TODAY} ${hour}:00:00`);
      expect(now).toBe(new Date(`${TODAY}T${hour}:00:00-05:00`).toISOString());
      expect(hourly).toEqual(first.hourly);
      temps.push(current.temp);
    }
    expect(temps[1]).toBeGreaterThan(temps[0]);
    await run('2026-12-24', '07');
    expect((await store.load()).hourly[0]).toEqual(first.hourly[48]);
    await store.save({ now: 'x', current: { time: '2026-12-24 08:00:00', temp: 1 }, hourly: [] });
    await run('2026-12-24', '09');
    expect((await store.load()).now).toBe('x');
    dataService.household.write('weather/current', first);
  });

  it('remembers what was opened, the same way each run, and keeps a later visit', async () => {
    const repository = new YamlMenuMemoryRepository({ filePath: path.join(home.dataDir, 'household/history/menu_memory') });
    const memory = repository.load();
    expect(memory['program:evening-wind-down']).toBeGreaterThan(memory['watchlist:film-night']);
    const before = snapshotTree(home.dataDir);
    await seedScreens({ ...home, today: TODAY, seed: 'test', timeZone: TIME_ZONE });
    expect(snapshotTree(home.dataDir)).toEqual(before);
    repository.save({ ...memory, 'watchlist:film-night': 4000000000 });
    await seedScreens({ ...home, today: '2026-12-24', seed: 'test', timeZone: TIME_ZONE });
    expect(repository.load()['watchlist:film-night']).toBe(4000000000);
  });
});
