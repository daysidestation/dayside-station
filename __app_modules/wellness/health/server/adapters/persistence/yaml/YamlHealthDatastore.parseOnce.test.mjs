// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { YamlHealthDatastore } from './YamlHealthDatastore.mjs';

const quiet = { debug() {}, info() {}, warn() {}, error() {} };

describe('YamlHealthDatastore reads', () => {
  it('parse a file again only after it changes, hand out copies, and still refuse a malformed file', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'health-parse-'));
    const store = new YamlHealthDatastore({
      dataService: { user: { resolvePath: (rel, user) => path.join(root, user, `${rel}.yml`) } }, logger: quiet,
    });
    expect(await store.loadAdjustedNutritionData('user')).toEqual({});
    await store.saveAdjustedNutritionData('user', { '2026-01-01': { calories: 1 } });
    // Count reads, not parser calls: the loader may resolve its own copy of js-yaml.
    const reads = vi.spyOn(fs, 'readFileSync');
    try {
      (await store.loadAdjustedNutritionData('user'))['2026-01-01'].calories = 99;
      expect(await store.loadAdjustedNutritionData('user')).toEqual({ '2026-01-01': { calories: 1 } });
      expect(reads.mock.calls.filter(([file]) => String(file).endsWith('nutriday_adjusted.yml'))).toHaveLength(1);
    } finally { reads.mockRestore(); }
    await store.saveAdjustedNutritionData('user', { '2026-01-01': { calories: 2 } });
    expect(await store.loadAdjustedNutritionData('user')).toEqual({ '2026-01-01': { calories: 2 } });
    fs.writeFileSync(path.join(root, 'user/lifelog/nutrition/nutriday_adjusted.yml'), 'a: [');
    await expect(store.loadAdjustedNutritionData('user')).rejects.toThrow();
  });

  it('the daily summary is written only when it says something new', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'health-same-'));
    const store = new YamlHealthDatastore({
      dataService: { user: { resolvePath: (rel, user) => path.join(root, user, `${rel}.yml`) } }, logger: quiet,
    });
    const file = path.join(root, 'user/lifelog/health.yml');
    await store.saveHealthData('user', { '2026-01-01': { date: '2026-01-01', weight: { lbs: 150 } } });
    const written = fs.statSync(file).ino;
    await store.saveHealthData('user', await store.loadHealthData('user'));
    expect(fs.statSync(file).ino).toBe(written);
    await store.saveHealthData('user', { '2026-01-01': { date: '2026-01-01', weight: { lbs: 151 } } });
    expect(fs.readFileSync(file, 'utf8')).toContain('151');
  });
});
