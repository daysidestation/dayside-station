import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
import { YamlFoodLogDatastore } from './YamlFoodLogDatastore.mjs';
import { YamlNutriListDatastore } from './YamlNutriListDatastore.mjs';
import { createNutriLog } from '../../../nutrition-records.mjs';

const logger = { info() {}, debug() {}, warn() {} };
function stores() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'health-nutrients-'));
  const foodLogs = new YamlFoodLogDatastore({ configService: { getUserDir: id => path.join(root, id) }, logger });
  const items = new YamlNutriListDatastore({ dataService: { user: { resolveDir: (relative, id) => path.join(root, id, relative) } }, logger });
  return { root, foodLogs, items };
}
const logWith = (item) => createNutriLog({ userId: 'alice', conversationId: 'device:alice',
  meal: { date: '2026-09-04', time: 'afternoon' }, timezone: 'America/Los_Angeles', timestamp: new Date('2026-09-04T19:00:00Z'),
  items: [{ id: 'banana0001', label: 'Banana', grams: 118, unit: 'g', amount: 118, icon: 'default', color: 'green',
    calories: 105, protein: 1.3, carbs: 27, fat: 0.4, ...item }] });
const storedItem = (root, id) => {
  const file = fs.readdirSync(path.join(root, 'alice'), { recursive: true }).map(String).find(name => name.endsWith('nutrilog.yml'));
  return Object.values(yaml.load(fs.readFileSync(path.join(root, 'alice', file), 'utf8'))).find(log => log.id === id).items[0];
};

describe('a food with one known and one unknown nutrient', () => {
  it('round-trips through the log file with the known one kept and the unknown one absent', async () => {
    const { root, foodLogs } = stores();
    const log = logWith({ nutrients: { potassium: 422 } });
    await foodLogs.save(log);

    const onDisk = storedItem(root, log.id);
    expect(onDisk.nutrients).toEqual({ potassium: 422 });
    expect(onDisk.sodium).toBeNull();

    const [item] = (await foodLogs.findById('alice', log.id)).items;
    expect(item.nutrients).toEqual({ calories: 105, protein: 1.3, carbs: 27, fat: 0.4, potassium: 422 });
    expect(item.nutrients).not.toHaveProperty('sodium');
    expect(item.sodium).toBeNull();
    expect(item.extraNutrients).toEqual({ potassium: 422 });

    // A second save and load changes nothing.
    await foodLogs.save(await foodLogs.findById('alice', log.id));
    expect(storedItem(root, log.id)).toEqual(onDisk);
  });

  it('keeps a stated zero as zero', async () => {
    const { foodLogs } = stores();
    const log = logWith({ sodium: 0, sugar: 14, nutrientProvenance: { sodium: { source: 'label', grams: 118 }, sugar: { source: 'label', grams: 118 } } });
    await foodLogs.save(log);
    const [item] = (await foodLogs.findById('alice', log.id)).items;
    expect(item.sodium).toBe(0);
    expect(item.nutrients).toMatchObject({ sodium: 0, sugar: 14 });
  });

  it('reads a row written before unknown had its own value: an unclaimed 0 is unknown', async () => {
    const { root, foodLogs } = stores();
    const log = logWith({});
    await foodLogs.save(log);
    const file = fs.readdirSync(path.join(root, 'alice'), { recursive: true }).map(String).find(name => name.endsWith('nutrilog.yml'));
    const full = path.join(root, 'alice', file);
    const document = yaml.load(fs.readFileSync(full, 'utf8'));
    Object.assign(document[log.id].items[0], { fiber: 0, sugar: 0, sodium: 0, cholesterol: 0 });
    fs.writeFileSync(full, yaml.dump(document));

    const [item] = (await new YamlFoodLogDatastore({ configService: { getUserDir: id => path.join(root, id) }, logger }).findById('alice', log.id)).items;
    expect([item.fiber, item.sugar, item.sodium, item.cholesterol]).toEqual([null, null, null, null]);
    expect(item.calories).toBe(105);
  });

  it('reaches the day list the same way, and day totals count only what is known', async () => {
    const { foodLogs, items } = stores();
    const log = logWith({ nutrients: { potassium: 422 } }).accept(new Date('2026-09-04T19:01:00Z'));
    await foodLogs.save(log);
    await items.syncFromLog(log);
    const [row] = await items.findByDate('alice', '2026-09-04');
    expect(row).toMatchObject({ calories: 105, sodium: null, nutrients: { potassium: 422 } });
  });
});
