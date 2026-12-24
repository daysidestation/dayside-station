// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readContent } from '../../../tools/config/demo/content.mjs';
import { HISTORY_DAYS, seedHealth } from '../../../tools/config/demo/health.mjs';
import { seedFitness } from '../../../tools/config/demo/fitness.mjs';
import { shiftDate } from '../../../tools/config/demo/random.mjs';
import { DataService } from '../../../__backend/src/1_adapters/persistence/files/DataService.mjs';
import { createHealthServices } from '../../../__app_modules/wellness/health/server/composition/runtime.mjs';
import { createHealthBudget } from '../../../__app_modules/wellness/health/server/composition/budget.mjs';
import { YamlMealTemplateDatastore } from '../../../__app_modules/wellness/health/server/adapters/persistence/yaml/YamlMealTemplateDatastore.mjs';
import { YamlMedicalReadingsDatastore } from '../../../__app_modules/wellness/health/server/adapters/persistence/yaml/YamlMedicalReadingsDatastore.mjs';
import { IconManifestStore } from '../../../__app_modules/wellness/health/server/adapters/persistence/IconManifestStore.mjs';
import { YamlObservationStore } from '../../../__app_modules/wellness/health/server/adapters/persistence/yaml/YamlObservationStore.mjs';
import { LogFoodFromUPC } from '../../../__app_modules/wellness/nutribot/server/application/usecases/LogFoodFromUPC.mjs';
import { MedicalReadingsService } from '../../../__app_modules/wellness/health/server/application/health/MedicalReadingsService.mjs';

const TODAY = '2026-12-22';
const PEOPLE = Object.fromEntries(Object.entries(readContent('health/people')).map(([role, { user }]) => [role, user]));
const noLog = { debug() {}, info() {}, warn() {}, error() {} };
let work;
const seed = (dataDir, today = TODAY, more = {}) => seedHealth({ dataDir, today, seed: 'test', timeZone: 'America/New_York', ...more });
const snapshot = (dir) => Object.fromEntries((fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true, withFileTypes: true }) : [])
  .filter((entry) => entry.isFile()).map((entry) => path.join(entry.parentPath, entry.name))
  .map((file) => [path.relative(dir, file), fs.readFileSync(file, 'utf8')]));

function appFor(dataDir) {
  const configService = {
    getDataDir: () => dataDir, getHeadOfHousehold: () => PEOPLE.planner,
    getHouseholdPath: (relative) => path.join(dataDir, 'household', relative || ''),
  };
  const dataService = new DataService({ configService });
  const services = createHealthServices({ dataService, configService, logger: noLog });
  return { dataService, ...services, budget: createHealthBudget({ dataService, ...services, logger: noLog }) };
}

let dataDir;
let app;
beforeAll(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'demo-health-test-'));
  dataDir = path.join(work, 'main');
  await seedFitness({ dataDir, today: TODAY, seed: 'test', timeZone: 'America/New_York', users: [] });
  await seed(dataDir);
  app = appFor(dataDir);
}, 60000);
afterAll(() => fs.rmSync(work, { recursive: true, force: true }));

describe('the demo Health data', () => {
  it.each([PEOPLE.planner, PEOPLE.rider])('gives %s a daily budget for every charted day', async (userId) => {
    const days = await app.budget.getBudgetRange(userId, shiftDate(TODAY, -30), shiftDate(TODAY, -1));
    expect(days).toHaveLength(30);
    for (const day of days) {
      expect(day.error).toBeUndefined();
      expect(day.budget).toBeGreaterThan(1200);
      expect(day.food).toBeGreaterThan(500);
      expect(day.food).toBeLessThan(3000);
      expect(day.complete).toBe(true);
      expect(day.stale).toBe(false);
    }
    expect(days.some((day) => day.exercise > 0)).toBe(true);
  });

  it('has today logged up to the evening, with the day still open', async () => {
    const today = await app.budget.getBudget(PEOPLE.planner, TODAY);
    expect(today.loggedEntries).toBeGreaterThan(0);
    expect(Number.isFinite(today.remaining)).toBe(true);
    expect(today.complete).toBe(false);
  });

  it('gives everyone their usual food', async () => {
    const eaten = async (userId, word) => (await app.nutriListStore.findByDateRange(userId, shiftDate(TODAY, -HISTORY_DAYS), TODAY)).filter((row) => row.name.toLowerCase().includes(word)).length;
    expect(await eaten(PEOPLE.rider, 'spinach')).toBeGreaterThan(60);
    expect(await eaten(PEOPLE.honeyLover, 'honey')).toBeGreaterThan(60);
  });

  it('shows weights, nutrition and steps in the daily summary', async () => {
    const daily = await app.healthService.execute(PEOPLE.planner, 7, new Date(TODAY + 'T17:00:00Z'));
    expect(daily[TODAY].weight.lbs).toBeGreaterThan(120);
    expect(daily[shiftDate(TODAY, -1)].nutrition.calories).toBeGreaterThan(700);
    expect(daily[shiftDate(TODAY, -1)].steps.count).toBeGreaterThan(3000);
  });

  it('fills medical, saved meals, saved foods and the kitchen scale', async () => {
    const { dataService } = app;
    const { metrics } = await new MedicalReadingsService({ store: new YamlMedicalReadingsDatastore({ dataService }), createId: () => 'x', logger: noLog }).listGrouped(PEOPLE.planner);
    expect(metrics.map((row) => row.metric)).toEqual(['bp', 'resting_hr']);
    expect(metrics[0].readings.length).toBeGreaterThan(3);
    expect(await new YamlMealTemplateDatastore({ dataService }).list(PEOPLE.rider)).toHaveLength(2);
    expect((await app.catalogService.getRecent(PEOPLE.planner, 50)).length).toBeGreaterThan(10);
    const scale = new YamlObservationStore({ dataService, logger: noLog }).listByDate(PEOPLE.planner, TODAY);
    expect(scale.map((row) => row.status).sort()).toEqual(['consumed', 'open']);
    expect(await app.nutriListStore.findByUuid(PEOPLE.planner, scale.find((row) => row.pairedEntryUuid).pairedEntryUuid)).toBeTruthy();
  });

  it('knows every food a visitor can scan, whole, so that nothing is looked up outside', async () => {
    const upcGateway = { lookup: () => { throw new Error('A scanned demo food was looked up outside.'); } };
    const scan = new LogFoodFromUPC({ messagingGateway: {}, upcGateway, foodLogStore: { save: async () => {} }, catalogService: app.catalogService, logger: noLog });
    const scannable = Object.entries(readContent('health/foods')).filter(([, { barcode }]) => barcode);
    expect(scannable).toHaveLength(5);
    for (const userId of [PEOPLE.planner, PEOPLE.rider]) {
      for (const [name, { barcode, grams }] of scannable) {
        const { success, product } = await scan.execute({ userId, conversationId: 'c', upc: barcode, headless: true });
        expect([success, product.name, product.serving]).toEqual([true, name, { size: grams, unit: 'g' }]);
      }
    }
  });

  it('is repeatable, moves forward without doubles, and keeps what people added', async () => {
    const [a, b] = ['a', 'b'].map((name) => path.join(work, name));
    await seed(a);
    await seed(b);
    const first = snapshot(a);
    expect(snapshot(b)).toEqual(first);
    await seed(a);
    expect(snapshot(a)).toEqual(first);

    const mine = appFor(a);
    await mine.nutriListStore.saveMany([{ userId: PEOPLE.planner, uuid: 'mine-1', name: 'Mystery soup', calories: 111, date: TODAY, mealTime: 'afternoon' }]);
    const [eaten, gone] = await mine.nutriListStore.findByDateRange(PEOPLE.planner, shiftDate(TODAY, -1), shiftDate(TODAY, -1));
    await mine.nutriListStore.update(PEOPLE.planner, eaten.uuid, { calories: 999 });
    await mine.nutriListStore.deleteById(PEOPLE.planner, gone.uuid);
    const steps = mine.dataService.user.read('lifelog/fitness', PEOPLE.planner);
    steps[TODAY].steps.steps_count = 12345;
    mine.dataService.user.write('lifelog/fitness', steps, PEOPLE.planner);
    await mine.budget.setGoals(PEOPLE.planner, { sex: 'female', heightIn: 68, birthYear: 1988, targetWeightLbs: 125 });
    const later = shiftDate(TODAY, 3);
    await seed(a, later);
    const after = appFor(a);
    const rows = await after.nutriListStore.findByDateRange(PEOPLE.planner, TODAY, later);
    expect(rows.filter((row) => row.uuid === 'mine-1')).toHaveLength(1);
    expect(new Set(rows.map((row) => row.uuid)).size).toBe(rows.length);
    expect(rows.filter((row) => row.date === TODAY && row.mealTime === 'evening').length).toBeGreaterThan(0);
    expect((await after.budget.getGoals(PEOPLE.planner)).targetWeightLbs).toBe(125);
    expect((await after.nutriListStore.findByUuid(PEOPLE.planner, eaten.uuid)).calories).toBe(999);
    expect(await after.nutriListStore.findByUuid(PEOPLE.planner, gone.uuid)).toBeFalsy();
    const counts = after.dataService.user.read('lifelog/fitness', PEOPLE.planner);
    expect(counts[TODAY].steps.steps_count).toBe(12345);
    expect(counts[shiftDate(TODAY, 1)].steps.steps_count).toBeGreaterThan(6000);
    expect(after.dataService.user.read('lifelog/weight', PEOPLE.planner)[later].measurement).toBeGreaterThan(100);
  }, 60000);

  it('follows the clock through the day', async () => {
    const live = path.join(work, 'live');
    const at = (time) => seed(live, time.slice(0, 10), { now: new Date(time + ':00-05:00') });
    const look = async (date) => {
      const { nutriListStore, dataService, budget } = appFor(live);
      const read = (file) => dataService.user.read(file, PEOPLE.planner);
      const rows = await nutriListStore.findByDateRange(PEOPLE.planner, date, date);
      const scale = read('lifelog/nutrition/observations').filter((row) => row.date === date);
      return {
        meals: [...new Set(rows.map((row) => row.mealTime))], times: [...rows.map((row) => row.createdAt), ...scale.map((row) => row.at)],
        steps: read('lifelog/fitness')[date]?.steps.steps_count ?? 0, weighed: Boolean(read('lifelog/weight')[date]),
        complete: (await budget.getBudget(PEOPLE.planner, date)).complete,
      };
    };
    await at(`${TODAY}T05:30`);
    expect(await look(TODAY)).toMatchObject({ meals: [], times: [], steps: 0, weighed: false });
    await at(`${TODAY}T07:00`);
    const early = await look(TODAY);
    expect(early).toMatchObject({ meals: [], times: [], weighed: true });
    await at(`${TODAY}T13:00`);
    const noon = await look(TODAY);
    expect(noon.meals).toEqual(['morning', 'afternoon']);
    expect(noon.times.every((time) => time <= `${TODAY} 13:00:00`)).toBe(true);
    expect(noon.steps).toBeGreaterThan(early.steps);
    const files = snapshot(live);
    await at(`${TODAY}T13:00`);
    expect(snapshot(live)).toEqual(files);
    await at(`${TODAY}T21:00`);
    const evening = await look(TODAY);
    expect(evening.meals).toContain('evening');
    expect(evening.steps).toBeGreaterThan(noon.steps);
    expect(evening.complete).toBe(false);

    // The same day whether it was written in one go or as it went along.
    for (const file of ['lifelog/weight', 'lifelog/fitness', 'lifelog/nutrition/nutriday']) {
      expect(appFor(live).dataService.user.read(file, PEOPLE.rider), file).toEqual(app.dataService.user.read(file, PEOPLE.rider));
    }
    const ids = async (services) => (await services.nutriListStore.findByDateRange(PEOPLE.rider, TODAY, TODAY)).map((row) => [row.uuid, row.calories]).sort();
    expect(await ids(appFor(live))).toEqual(await ids(app));

    const later = shiftDate(TODAY, 2);
    await at(`${later}T21:00`);
    const between = await look(shiftDate(TODAY, 1));
    expect(between).toMatchObject({ weighed: true, complete: true });
    expect(between.meals).toContain('evening');
    expect((await look(TODAY)).complete).toBe(true);
    expect((await look(later)).complete).toBe(false);
  }, 60000);

  it('has a picture for every food, served by the app', async () => {
    const [home, mediaDir] = [path.join(work, 'icons'), path.join(work, 'icons-media')];
    await seed(home, TODAY, { mediaDir });
    const { nutriListStore, catalogService, dataService } = appFor(home);
    const icons = new IconManifestStore({ dataService, mediaRoot: mediaDir, logger: noLog });
    const rows = (await Promise.all(Object.values(PEOPLE).map((userId) => nutriListStore.findByDateRange(userId, shiftDate(TODAY, -HISTORY_DAYS), TODAY)))).flat();
    const saved = await catalogService.getRecent(PEOPLE.planner, 50);
    const wanted = new Set([...rows, ...saved].map((row) => row.icon));
    expect(wanted.size).toBeGreaterThan(20);
    for (const icon of wanted) expect((await icons.resolveRendered(icon))?.contentType, icon).toBe('image/png');
    expect(icons.list().length).toBeGreaterThan(wanted.size); // and more for what visitors log

    // The household's own list stays.
    const manifest = path.join(home, 'household/apps/health/icon-manifest.yml');
    fs.writeFileSync(manifest, 'icons: {}\n');
    await seed(home, TODAY, { mediaDir });
    expect(fs.readFileSync(manifest, 'utf8')).toBe('icons: {}\n');
  }, 60000);

  it('writes nothing on a dry run', async () => {
    const dry = path.join(work, 'dry');
    expect((await seed(dry, TODAY, { dryRun: true })).foodEntries).toBeGreaterThan(600);
    expect(fs.existsSync(dry)).toBe(false);
  });
});
