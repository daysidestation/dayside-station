/**
 * Ninety days of made-up Health data: weigh-ins, meals, goals, steps, kitchen
 * scale readings and a few manual medical readings. Smoothed weights and daily
 * food totals come from the app's own code. The numbers are fiction and nothing
 * here is advice.
 */
import path from 'node:path';
import { v5 as uuidv5 } from 'uuid';
import { DataService } from '../../../__backend/src/1_adapters/persistence/files/DataService.mjs';
import { YamlFoodCatalogDatastore } from '../../../__app_modules/wellness/health/server/adapters/persistence/yaml/YamlFoodCatalogDatastore.mjs';
import { YamlHealthDatastore } from '../../../__app_modules/wellness/health/server/adapters/persistence/yaml/YamlHealthDatastore.mjs';
import { YamlHealthGoalsDatastore } from '../../../__app_modules/wellness/health/server/adapters/persistence/yaml/YamlHealthGoalsDatastore.mjs';
import { YamlMealTemplateDatastore } from '../../../__app_modules/wellness/health/server/adapters/persistence/yaml/YamlMealTemplateDatastore.mjs';
import { YamlMedicalReadingsDatastore } from '../../../__app_modules/wellness/health/server/adapters/persistence/yaml/YamlMedicalReadingsDatastore.mjs';
import { YamlNutriListDatastore } from '../../../__app_modules/wellness/health/server/adapters/persistence/yaml/YamlNutriListDatastore.mjs';
import { BudgetService } from '../../../__app_modules/wellness/health/server/application/health/BudgetService.mjs';
import { MedicalReadingsService } from '../../../__app_modules/wellness/health/server/application/health/MedicalReadingsService.mjs';
import { TemplateService } from '../../../__app_modules/wellness/health/server/application/health/TemplateService.mjs';
import { WeightProcessor } from '../../../__app_modules/wellness/health/server/application/health/analytics/WeightProcessor.mjs';
import { FoodCatalogEntry } from '../../../__app_modules/wellness/health/server/domain/health/entities/FoodCatalogEntry.mjs';
import { between, makeRandom, pick, shiftDate } from './random.mjs';

/** Who fills which part. To swap a person, change the username here only. */
export const PEOPLE = { planner: 'olive', rider: 'popeye', honeyLover: 'winnie' };
export const HISTORY_DAYS = 90;
const SCALE_ID = 'demo-kitchen-scale';

// grams, calories, protein, carbs, fat, fiber, sugar, sodium, color (green = eat freely, orange = a little goes far)
const FOODS = {
  'Porridge with apple': [260, 270, 8, 48, 5, 7, 14, 60, 'yellow'],
  'Two boiled eggs': [100, 155, 13, 1, 11, 0, 1, 124, 'yellow'],
  'Toast and butter': [70, 215, 5, 28, 9, 3, 3, 280, 'orange'],
  'Tea with milk': [240, 25, 1, 3, 1, 0, 3, 20, 'green'],
  'Can of spinach': [240, 65, 7, 8, 1, 6, 1, 420, 'green'],
  'Second can of spinach': [240, 65, 7, 8, 1, 6, 1, 420, 'green'],
  'Spinach omelet': [220, 320, 22, 5, 23, 3, 2, 480, 'yellow'],
  'Spinach pie': [230, 430, 15, 38, 24, 5, 4, 690, 'orange'],
  'Hamburger, paid for today': [230, 540, 30, 42, 27, 3, 8, 760, 'orange'],
  'Grilled fish': [170, 240, 37, 0, 9, 0, 0, 150, 'yellow'],
  'Roast chicken': [150, 285, 38, 0, 14, 0, 0, 140, 'yellow'],
  'Baked potato': [200, 185, 5, 42, 0, 4, 2, 20, 'yellow'],
  'Green salad': [180, 60, 3, 9, 2, 4, 5, 90, 'green'],
  'Vegetable soup': [330, 160, 6, 26, 4, 6, 8, 590, 'green'],
  'Lentil stew': [340, 330, 19, 50, 6, 13, 7, 540, 'yellow'],
  'Cheese sandwich': [150, 390, 17, 37, 19, 3, 4, 720, 'orange'],
  'Pear': [170, 100, 1, 26, 0, 5, 17, 2, 'green'],
  'Handful of almonds': [28, 165, 6, 6, 14, 4, 1, 0, 'orange'],
  'Olives': [40, 55, 0, 3, 5, 1, 0, 290, 'yellow'],
  'Bread and honey': [80, 250, 5, 50, 3, 2, 24, 230, 'orange'],
  'Honey, by the spoon': [42, 128, 0, 35, 0, 0, 34, 2, 'orange'],
  'Honey, by the pot': [63, 192, 0, 52, 0, 0, 51, 3, 'orange'],
  'Glass of milk': [240, 120, 8, 12, 5, 0, 12, 105, 'yellow'],
  'Carrot sticks': [80, 33, 1, 8, 0, 2, 4, 55, 'green'],
  'Honey cake': [70, 245, 4, 40, 8, 1, 24, 180, 'orange'],
};

// meal: hour, chance it is logged, one set of foods is picked
const MEALS = {
  planner: {
    morning: ['07:20', 1, [['Porridge with apple', 'Tea with milk'], ['Two boiled eggs', 'Toast and butter', 'Tea with milk'], ['Spinach omelet', 'Tea with milk']]],
    afternoon: ['12:35', 0.97, [['Vegetable soup', 'Toast and butter'], ['Cheese sandwich', 'Pear'], ['Green salad', 'Two boiled eggs', 'Olives']]],
    evening: ['18:25', 1, [['Roast chicken', 'Baked potato', 'Green salad'], ['Lentil stew', 'Green salad'], ['Grilled fish', 'Baked potato', 'Green salad'], ['Spinach pie', 'Green salad']]],
    night: ['20:40', 0.4, [['Pear'], ['Handful of almonds'], ['Honey cake']]],
  },
  rider: {
    morning: ['07:05', 1, [['Spinach omelet', 'Toast and butter', 'Can of spinach'], ['Porridge with apple', 'Two boiled eggs', 'Can of spinach']]],
    afternoon: ['12:40', 1, [['Hamburger, paid for today', 'Can of spinach'], ['Cheese sandwich', 'Can of spinach', 'Pear'], ['Lentil stew', 'Can of spinach']]],
    evening: ['18:25', 1, [['Roast chicken', 'Baked potato', 'Can of spinach'], ['Grilled fish', 'Baked potato', 'Can of spinach', 'Second can of spinach'], ['Spinach pie', 'Can of spinach']]],
    night: ['20:30', 0.5, [['Second can of spinach'], ['Handful of almonds'], ['Glass of milk']]],
  },
  honeyLover: {
    morning: ['08:00', 1, [['Bread and honey', 'Glass of milk'], ['Porridge with apple', 'Honey, by the spoon']]],
    afternoon: ['11:00', 1, [['Honey, by the pot'], ['Honey, by the spoon', 'Pear'], ['Bread and honey']]],
    evening: ['17:30', 0.9, [['Vegetable soup', 'Honey, by the spoon'], ['Roast chicken', 'Carrot sticks', 'Honey, by the spoon']]],
  },
};

const BODIES = {
  // middle weight, slow swing, body fat, steps
  planner: { lbs: 132, swing: 2.6, fat: 25.5, steps: [6200, 11800], bmr: 1290 },
  rider: { lbs: 181, swing: 4.2, fat: 20.5, steps: [4200, 9000], bmr: 1740 },
};
const GOALS = {
  planner: {
    sex: 'female', heightIn: 68, birthYear: 1988, targetWeightLbs: 128, weeklyRateLbs: 0.4, activityBaseline: 1.4, budgetFloor: 1300, targetBodyFatPct: 24,
    macroGoals: { proteinG: 85, carbsG: 190, fatG: 60 },
    watchMicros: [{ key: 'fiber', limit: 25, direction: 'floor' }, { key: 'sodium', limit: 2300, direction: 'ceiling' }],
  },
  rider: {
    sex: 'male', heightIn: 70, birthYear: 1985, targetWeightLbs: 174, weeklyRateLbs: 0.6, activityBaseline: 1.35, budgetFloor: 1600, targetBodyFatPct: 17,
    macroGoals: { proteinG: 140, carbsG: 210, fatG: 75 },
    watchMicros: [{ key: 'fiber', limit: 30, direction: 'floor' }, { key: 'sodium', limit: 2300, direction: 'ceiling' }],
  },
};
// metric, unit, value range, second value range, notes; one reading of each every two weeks
const READINGS = {
  planner: [
    ['bp', 'mmHg', [108, 118], [68, 76], ['Taken after a sit-down, which took some arranging.', 'Taken before the grocery bill arrived.', '']],
    ['resting_hr', 'bpm', [62, 68], null, ['', 'Counted twice to be sure.']],
  ],
  rider: [
    ['bp', 'mmHg', [114, 126], [72, 82], ['The cuff was a tight fit. Forearms.', '', 'Whistled the whole time.']],
    ['resting_hr', 'bpm', [56, 63], null, ['Before breakfast.', '']],
  ],
};
const SAVED_MEALS = {
  planner: [['Weekday Breakfast', ['Porridge with apple', 'Tea with milk']], ['Soup and Toast', ['Vegetable soup', 'Toast and butter']]],
  rider: [['Strong to the Finish', ['Spinach omelet', 'Toast and butter', 'Can of spinach']], ['Can and Another Can', ['Can of spinach', 'Second can of spinach']]],
  honeyLover: [['A Little Something', ['Honey, by the spoon']]],
};

const dayNumber = date => Date.parse(date + 'T00:00:00.000Z') / 86400000;
const round1 = value => Math.round(value * 10) / 10;
const idFor = (...parts) => uuidv5(['dayside-demo', ...parts].join(':'), uuidv5.URL);

function foodRow(name, factor = 1) {
  const [grams, calories, protein, carbs, fat, fiber, sugar, sodium, color] = FOODS[name];
  const part = value => Math.round(value * factor);
  return {
    name, grams: part(grams), calories: part(calories), protein: part(protein), carbs: part(carbs), fat: part(fat),
    fiber: part(fiber), sugar: part(sugar), sodium: part(sodium), cholesterol: 0, color,
  };
}

function planMeals(role, dates, today, seed) {
  const userId = PEOPLE[role];
  const rows = [];
  for (const date of dates) {
    for (const [mealTime, [clock, chance, choices]] of Object.entries(MEALS[role])) {
      // Today has breakfast only; the rest of the day is still to come.
      if (date === today && mealTime !== 'morning') continue;
      const random = makeRandom(`${seed}:food:${role}:${date}:${mealTime}`);
      if (random() >= chance) continue;
      pick(random, choices).forEach((name, index) => rows.push({
        ...foodRow(name, between(random, 0.88, 1.14)),
        uuid: idFor('food', userId, date, mealTime, String(index)),
        foodId: idFor('catalog', userId, name), userId, date, mealTime,
        createdAt: `${date} ${clock}:00`, settledAt: `${date} ${clock}:00`,
        settled: true, settledBy: 'user', microsSource: 'catalog', logId: 'DEMO', log_uuid: 'DEMO',
      }));
    }
  }
  return rows;
}

/** Weigh-ins as a scale would send them, about five a week. */
function planWeighIns(role, today, seed) {
  const { lbs, swing, fat } = BODIES[role];
  const rows = [];
  // A month of lead-in lets the running averages settle before the first day anyone sees.
  for (let date = shiftDate(today, -HISTORY_DAYS - 30); date <= today; date = shiftDate(date, 1)) {
    const random = makeRandom(`${seed}:weight:${role}:${date}`);
    if (random() > 0.72 && date !== today) continue;
    const season = Math.cos((dayNumber(date) - 20674) / 360 * 2 * Math.PI);
    rows.push({ date, time: '06:50:00', lbs: round1(lbs + swing * season + between(random, -0.9, 0.9)), fat_percent: round1(fat + season + between(random, -0.3, 0.3)) });
  }
  return rows;
}

async function smoothWeights(weighIns, timeZone, logger) {
  let smoothed = {};
  const last = weighIns.at(-1).date;
  const store = { load: async () => weighIns, save: async (_user, _name, data) => { smoothed = data; } };
  await new WeightProcessor({ lifelogStore: store, timezone: timeZone, logger }).process('demo');
  // The processor fills forward to the real clock's date; the demo stops at its own.
  return Object.fromEntries(Object.entries(smoothed).filter(([date]) => date <= last));
}

function planSteps(role, dates, today, seed) {
  const { steps: [low, high], bmr } = BODIES[role];
  return Object.fromEntries(dates.filter(date => date < today).map(date => {
    const random = makeRandom(`${seed}:steps:${role}:${date}`);
    const count = Math.round(between(random, low, high));
    return [date, { steps: { steps_count: count, bmr, duration: Math.round(count / 105), calories: Math.round(count * 0.038), maxHeartRate: Math.round(between(random, 104, 122)), avgHeartRate: Math.round(between(random, 72, 82)) }, activities: [] }];
  }));
}

/** The kitchen scale: a few weights already matched to breakfast, and one from this morning still to match. */
function planScale(userId, meals, dates, today) {
  const rows = [];
  for (const date of dates.slice(-7)) {
    const entry = meals.find(row => row.date === date && row.mealTime === 'morning');
    if (!entry) continue;
    rows.push({
      id: idFor('scale', userId, date), kind: 'weight', value: entry.grams, unit: 'g', scaleId: SCALE_ID,
      at: `${date} 07:02:00`, date, status: 'consumed', pairedEntryUuid: entry.uuid,
    });
  }
  rows.push({
    id: idFor('scale', userId, today, 'open'), kind: 'weight', value: 142, unit: 'g', scaleId: SCALE_ID,
    at: `${today} 07:31:00`, date: today, status: 'open', pairedEntryUuid: null,
  });
  return rows;
}

function catalogEntries(userId, meals) {
  const byFood = Map.groupBy(meals, row => row.name);
  return [...byFood].map(([name, rows]) => {
    const { grams, color: _color, name: _name, ...nutrients } = foodRow(name);
    const usage = Map.groupBy(rows, row => row.mealTime);
    return new FoodCatalogEntry({
      id: idFor('catalog', userId, name), name, nutrients, baseGrams: grams, source: 'manual',
      useCount: rows.length, lastUsed: rows.at(-1).date, createdAt: rows[0].createdAt,
      usageByBucket: Object.fromEntries([...usage].map(([bucket, used]) => [bucket, {
        count: used.length, lastUsed: used.at(-1).date, quantity: { grams, unit: 'g', amount: grams },
      }])),
    });
  });
}

export async function seedHealth({ dataDir, today, seed, timeZone, dryRun = false }) {
  const dates = Array.from({ length: HISTORY_DAYS + 1 }, (_, index) => shiftDate(today, index - HISTORY_DAYS));
  const meals = Object.fromEntries(Object.keys(MEALS).map(role => [role, planMeals(role, dates, today, seed)]));
  const weighIns = Object.fromEntries(Object.keys(BODIES).map(role => [role, planWeighIns(role, today, seed)]));
  const readingDates = dates.filter(date => dayNumber(date) % 14 === 3);
  const counts = {
    foodEntries: Object.values(meals).reduce((total, rows) => total + rows.length, 0),
    weighIns: Object.values(weighIns).reduce((total, rows) => total + rows.length, 0),
    readings: readingDates.length * Object.values(READINGS).flat().length,
  };
  if (dryRun) return counts;

  const logger = { debug() {}, info() {}, warn: console.warn, error: console.error };
  const dataService = new DataService({
    configService: {
      getDataDir: () => dataDir, getHeadOfHousehold: () => PEOPLE.planner,
      getHouseholdPath: relative => path.join(dataDir, 'household', relative || ''),
    },
  });
  const clock = { now: () => Date.parse(today + 'T12:00:00.000Z') };
  const healthStore = new YamlHealthDatastore({ dataService, logger });
  const ledger = new YamlNutriListDatastore({ dataService, logger });
  const catalog = new YamlFoodCatalogDatastore({ dataService, logger });
  const goalsStore = new YamlHealthGoalsDatastore({ dataService });
  const budget = new BudgetService({ goalsStore, healthStore, nutriListStore: ledger, clock, logger });
  const templateStore = new YamlMealTemplateDatastore({ dataService });

  for (const [role, rows] of Object.entries(meals)) {
    const userId = PEOPLE[role];
    const saved = new Set((await ledger.findByDateRange(userId, dates[0], today)).map(row => row.uuid));
    await ledger.saveMany(rows.filter(row => !saved.has(row.uuid)));

    const known = new Set((await catalog.getAll(userId)).map(entry => entry.id));
    for (const entry of catalogEntries(userId, rows)) if (!known.has(entry.id)) await catalog.save(entry, userId);

    for (const [name, foods] of SAVED_MEALS[role]) {
      const id = idFor('meal', userId, name);
      if (await templateStore.getById(id, userId)) continue;
      const nutriListStore = ledger;
      await new TemplateService({ templateStore, nutriListStore, clock, createId: () => id, logger })
        .create({ name, components: foods.map(food => foodRow(food)) }, userId);
    }
  }

  for (const role of Object.keys(BODIES)) {
    const userId = PEOPLE[role];
    const weights = { ...await healthStore.loadWeightData(userId), ...await smoothWeights(weighIns[role], timeZone, logger) };
    dataService.user.write('lifelog/weight', Object.fromEntries(Object.entries(weights).sort(([a], [b]) => a.localeCompare(b))), userId);
    dataService.user.write('lifelog/fitness', { ...planSteps(role, dates, today, seed), ...await healthStore.loadFitnessData(userId) }, userId);
    if (!await budget.getGoals(userId)) await budget.setGoals(userId, GOALS[role]);

    const closed = Object.fromEntries(dates.filter(date => date < today).map(date => [date, { status: 'done', at: `${date}T21:15:00.000Z` }]));
    await healthStore.saveDayClosedData(userId, { ...closed, ...await healthStore.loadDayClosedData(userId) });

    const scalePath = 'lifelog/nutrition/observations';
    const observations = dataService.user.read(scalePath, userId) || [];
    const planned = planScale(userId, meals[role], dates, today);
    // Yesterday's unmatched weight was only ever this seeder's prop, so it goes when the day turns over.
    const props = new Set(dates.slice(0, -1).map(date => idFor('scale', userId, date, 'open')));
    const kept = observations.filter(row => !(props.has(row.id) && row.status === 'open'));
    const present = new Set(kept.map(row => row.id));
    dataService.user.write(scalePath, [...kept, ...planned.filter(row => !present.has(row.id))], userId);

    const medicalStore = new YamlMedicalReadingsDatastore({ dataService });
    const existing = new Set((await medicalStore.load(userId)).readings.map(reading => reading.id));
    for (const date of readingDates) {
      for (const [metric, unit, range, second, notes] of READINGS[role]) {
        const id = idFor('reading', userId, metric, date);
        if (existing.has(id)) continue;
        const random = makeRandom(`${seed}:reading:${role}:${metric}:${date}`);
        await new MedicalReadingsService({ store: medicalStore, createId: () => id, logger }).add({
          metric, unit, date, value: Math.round(between(random, ...range)),
          value2: second ? Math.round(between(random, ...second)) : null, note: pick(random, notes),
        }, userId);
      }
    }
  }
  return counts;
}
