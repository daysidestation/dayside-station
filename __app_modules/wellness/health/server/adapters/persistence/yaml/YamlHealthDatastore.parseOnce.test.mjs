// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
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
    const parse = vi.spyOn(yaml, 'load');
    try {
      (await store.loadAdjustedNutritionData('user'))['2026-01-01'].calories = 99;
      expect(await store.loadAdjustedNutritionData('user')).toEqual({ '2026-01-01': { calories: 1 } });
      expect(parse).toHaveBeenCalledTimes(1);
    } finally { parse.mockRestore(); }
    await store.saveAdjustedNutritionData('user', { '2026-01-01': { calories: 2 } });
    expect(await store.loadAdjustedNutritionData('user')).toEqual({ '2026-01-01': { calories: 2 } });
    fs.writeFileSync(path.join(root, 'user/lifelog/nutrition/nutriday_adjusted.yml'), 'a: [');
    await expect(store.loadAdjustedNutritionData('user')).rejects.toThrow();
  });
});
