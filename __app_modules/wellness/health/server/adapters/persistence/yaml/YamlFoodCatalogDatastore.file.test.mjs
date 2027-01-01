import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import yaml from 'js-yaml';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FoodCatalogEntry } from '../../../domain/health/entities/FoodCatalogEntry.mjs';
import { YamlFoodCatalogDatastore } from './YamlFoodCatalogDatastore.mjs';

const row = (id, extra = {}) => ({ id, name: `Food ${id}`, normalizedName: `food ${id}`, nutrients: { calories: 10 }, useCount: 1,
  lastUsed: '2026-12-01', createdAt: '2026-12-01T00:00:00Z', ...extra });
const entry = (id, extra) => new FoodCatalogEntry(row(id, extra));

describe('YamlFoodCatalogDatastore on a real file', () => {
  let dir, file, store;
  const put = value => writeFileSync(file, typeof value === 'string' ? value : yaml.dump(value, { lineWidth: -1 }));
  const saved = () => yaml.load(readFileSync(file, 'utf8'));
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'food-catalog-'));
    file = join(dir, 'food_catalog.yml');
    store = new YamlFoodCatalogDatastore({ dataService: { user: { resolvePath: () => file } } });
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('starts from no file, and leaves an empty list after the last food goes', async () => {
    expect(await store.getAll('u')).toEqual([]);
    await store.save(entry('a'), 'u');
    expect(saved().map(food => food.id)).toEqual(['a']);
    expect(await store.removeById('a', 'u')).toBe(true);
    expect(readFileSync(file, 'utf8')).toBe('[]\n');
    expect(await store.getAll('u')).toEqual([]);
    expect(readdirSync(dir)).toEqual(['food_catalog.yml']);
  });

  it('changes one food and copies the text of the others, unknown fields and all', async () => {
    const extensions = {
      laterField: { brand: 'local' }, serving: { size: 3, unit: 'g', laterUnit: 'pinch' },
      usageByBucket: { morning: { count: 1, laterBucket: true, quantity: { grams: 3, laterQuantity: 'kept' } } },
      quickInputUsageIds: ['previous'],
    };
    put([row('a', { note: 'line one\n- not a row\n' }), row('b', extensions), row('c', { later: true })]);
    const before = readFileSync(file, 'utf8');
    const food = await store.getById('b', 'u');
    food.quickInputUsageIds = [];
    food.recordUsage('2026-12-30', { bucket: 'morning' });
    await store.save(food, 'u');
    const edited = saved()[1];
    expect(edited).toMatchObject({
      id: 'b', useCount: 2, lastUsed: '2026-12-30', laterField: extensions.laterField,
      serving: { amount: 3, unit: 'g', laterUnit: 'pinch' },
      usageByBucket: { morning: { count: 2, laterBucket: true, quantity: { grams: 3, laterQuantity: 'kept' } } },
    });
    expect(edited).not.toHaveProperty('quickInputUsageIds');
    expect(edited.serving).not.toHaveProperty('size');
    const [first, , last] = [0, 1, 2].map(index => yaml.dump([yaml.load(before)[index]], { lineWidth: -1 }));
    const after = readFileSync(file, 'utf8');
    expect(after.startsWith(first)).toBe(true);
    expect(after.endsWith(last)).toBe(true);
  });

  it('keeps every one of several saves made at once', async () => {
    put([row('a')]);
    await Promise.all(['b', 'c', 'd', 'e'].map(id => store.save(entry(id), 'u')));
    expect(saved().map(food => food.id).sort()).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('does not bring back a cleared serving or prior portion values on an updated bucket', async () => {
    put([row('a', {
      serving: { amount: 2, unit: 'cups', laterUnit: true },
      usageByBucket: { morning: { count: 1, quantity: { amount: 2, unit: 'cups', laterQuantity: 7 } } },
    })]);
    const food = await store.getById('a', 'u');
    food.serving = null;
    food.recordUsage('2026-12-30', { bucket: 'morning', quantity: { grams: 50 } });
    await store.save(food, 'u');
    expect(saved()[0].serving).toBeNull();
    expect(saved()[0].usageByBucket.morning.quantity).toEqual({ grams: 50, laterQuantity: 7 });
  });

  it('retains additional fields when the repair tools reshape the whole catalog in memory', async () => {
    let rows = [row('a', { laterField: 'kept' }), row('b', { laterField: 'also kept' })];
    const memory = new YamlFoodCatalogDatastore({
      dataService: { user: { read: () => rows, write: (_path, next) => { rows = next; } } },
    });
    await memory.save(entry('a', { favorite: true }), 'u');
    expect(rows).toMatchObject([
      { id: 'a', laterField: 'kept', favorite: true }, { id: 'b', laterField: 'also kept', favorite: false },
    ]);
  });

  it('sees an edit made to the file by someone else, before a read and before a save', async () => {
    put([row('a')]);
    await store.getAll('u');
    put([row('a', { name: 'Renamed food', normalizedName: 'renamed food' }), row('b')]);
    expect((await store.findByNormalizedName('Renamed  Food', 'u')).id).toBe('a');
    put([row('a'), row('b'), row('z')]);
    await store.save(entry('c'), 'u');
    expect(saved().map(food => food.id)).toEqual(['a', 'b', 'z', 'c']);
  });

  it('hands out copies: changing one changes nothing until it is saved', async () => {
    put([row('a')]);
    const mine = await store.getById('a', 'u');
    mine.nutrients.calories = 999;
    expect((await store.getById('a', 'u')).nutrients.calories).toBe(10);
    await store.save(mine, 'u');
    mine.microBasis.fiber = { value: 1 };
    mine.nutrients.calories = 1;
    const again = await store.getById('a', 'u');
    expect(again.nutrients.calories).toBe(999);
    expect(again.microBasis).toEqual({});
  });

  it('gives a food without an ID one that stays', async () => {
    const { id, ...bare } = row('a', { later: 'kept' });
    void id;
    put([bare, row('b')]);
    const [first] = await store.getAll('u');
    expect(saved()[0]).toMatchObject({ id: first.id, later: 'kept' });
    expect((await store.getAll('u'))[0].id).toBe(first.id);
  });

  it('reads a list written another way', async () => {
    put('# foods\n[{id: a, name: Food a, lastUsed: "2026-12-01", createdAt: "2026-12-01"}]\n');
    expect((await store.getAll('u')).map(food => food.id)).toEqual(['a']);
    await store.save(entry('b'), 'u');
    expect(saved().map(food => food.id)).toEqual(['a', 'b']);
  });

  it('never replaces a damaged file or one that is no list', async () => {
    for (const text of ['- id: a\n  name: "open\n- id: b\n', 'foods: {}\n']) {
      put(text);
      await expect(store.getAll('u')).rejects.toThrow();
      await expect(store.save(entry('c'), 'u')).rejects.toThrow();
      expect(readFileSync(file, 'utf8')).toBe(text);
    }
  });
});
