import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import { YamlSavedMealsDatastore } from "./YamlSavedMealsDatastore.mjs";

const MEAL = { id: 'm1', name: 'Protein breakfast', items: [{ name: 'Eggs', calories: 140 }] };

describe('saved meal lists', () => {
  let root, target, store;
  const user = 'member';
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'saved-meals-'));
    target = path.join(root, 'users', user, 'apps/health/meals.yml');
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const dataService = new DataService({ configService: { getDataDir: () => root } });
    store = new YamlSavedMealsDatastore({ dataService });
  });
  afterEach(() => { vi.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true }); });

  it('keeps older meals and unknown fields on an update and a removal', async () => {
    const earlier = { ...MEAL, extra: { source: 'prior' } };
    const other = { id: 'other', name: 'Pie', items: [{ name: 'Apple', extra: true }] };
    fs.writeFileSync(target, JSON.stringify([earlier, other]));
    await store.save({ ...MEAL, useCount: 1 }, user);
    expect(await store.list(user)).toEqual([{ ...earlier, useCount: 1 }, other]);
    await store.remove(MEAL.id, user);
    expect(await store.list(user)).toEqual([other]);
  });
  it('refuses to save or remove meals when the existing list is damaged', async () => {
    for (const source of ['older: [bad', 'meal: old', '', 'null', 'false']) {
      fs.writeFileSync(target, source);
      expect(await store.list(user)).toEqual([]);
      await expect(store.save(MEAL, user)).rejects.toMatchObject({ code: 'MEALS_WRITE_FAILED' });
      await expect(store.remove(MEAL.id, user)).rejects.toMatchObject({ code: 'MEALS_WRITE_FAILED' });
      expect(fs.readFileSync(target, 'utf8')).toBe(source);
    }
  });
  it('creates a missing list but never replaces one it cannot read', async () => {
    await store.save(MEAL, user);
    expect(await store.getById(MEAL.id, user)).toEqual(MEAL);
    const read = fs.readFileSync;
    const original = read(target, 'utf8');
    vi.spyOn(fs, 'readFileSync').mockImplementation((file, ...args) => {
      if (file === target) throw Object.assign(new Error('read failed'), { code: 'EIO' });
      return read(file, ...args);
    });
    await expect(store.save({ ...MEAL, id: 'other' }, user)).rejects.toMatchObject({ code: 'MEALS_WRITE_FAILED' });
    await expect(store.remove(MEAL.id, user)).rejects.toMatchObject({ code: 'MEALS_WRITE_FAILED' });
    expect(read(target, 'utf8')).toBe(original);
  });
});

describe('YamlSavedMealsDatastore.save', () => {
  it('resolves when dataService.user.write succeeds (returns true)', async () => {
    const store = new YamlSavedMealsDatastore({
      dataService: { user: { readStrictEntry: () => ({ found: false }), write: () => true } },
    });
    await expect(store.save(MEAL, 'kckern')).resolves.toBeUndefined();
  });

  it('resolves when dataService.user.write returns undefined (legacy/void success)', async () => {
    const store = new YamlSavedMealsDatastore({
      dataService: { user: { readStrictEntry: () => ({ found: false }), write: () => undefined } },
    });
    await expect(store.save(MEAL, 'kckern')).resolves.toBeUndefined();
  });

  it('rejects with a coded MEALS_WRITE_FAILED error when write returns false', async () => {
    const store = new YamlSavedMealsDatastore({
      dataService: { user: { readStrictEntry: () => ({ found: false }), write: () => false } },
    });
    await expect(store.save(MEAL, 'kckern')).rejects.toThrow(/MEALS_WRITE_FAILED/);
    try {
      await store.save(MEAL, 'kckern');
      throw new Error('expected save to reject');
    } catch (err) {
      expect(err.code).toBe('MEALS_WRITE_FAILED');
      expect(err.message).toContain('apps/health/meals');
      expect(err.message).toContain('kckern');
    }
  });
});

describe('YamlSavedMealsDatastore.remove', () => {
  it('resolves when dataService.user.write succeeds (returns true)', async () => {
    const store = new YamlSavedMealsDatastore({
      dataService: { user: { readStrictEntry: () => ({ found: true, value: [MEAL] }), write: () => true } },
    });
    await expect(store.remove('m1', 'kckern')).resolves.toBeUndefined();
  });

  it('rejects with a coded MEALS_WRITE_FAILED error when write returns false', async () => {
    const store = new YamlSavedMealsDatastore({
      dataService: { user: { readStrictEntry: () => ({ found: true, value: [MEAL] }), write: () => false } },
    });
    await expect(store.remove('m1', 'kckern')).rejects.toThrow(/MEALS_WRITE_FAILED/);
  });
});
