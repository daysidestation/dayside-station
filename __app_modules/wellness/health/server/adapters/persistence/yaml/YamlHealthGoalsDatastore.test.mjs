import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import { BudgetService } from '../../../application/health/BudgetService.mjs';
import { YamlHealthGoalsDatastore } from "./YamlHealthGoalsDatastore.mjs";

const GOALS = {
  targetWeightLbs: 180, weeklyRateLbs: 1, activityBaseline: 1.35,
  budgetFloor: 1200, heightIn: 70, birthYear: 1986, sex: 'male',
};

describe('YamlHealthGoalsDatastore.save', () => {
  it('resolves when dataService.user.write succeeds (returns true)', async () => {
    const store = new YamlHealthGoalsDatastore({
      dataService: { user: { write: () => true } },
    });
    await expect(store.save(GOALS, 'kckern')).resolves.toBeUndefined();
  });

  it('resolves when dataService.user.write returns undefined (legacy/void success)', async () => {
    const store = new YamlHealthGoalsDatastore({
      dataService: { user: { write: () => undefined } },
    });
    await expect(store.save(GOALS, 'kckern')).resolves.toBeUndefined();
  });

  it('rejects with a coded GOALS_WRITE_FAILED error when write returns false', async () => {
    const store = new YamlHealthGoalsDatastore({
      dataService: { user: { write: () => false } },
    });
    await expect(store.save(GOALS, 'kckern')).rejects.toThrow(/GOALS_WRITE_FAILED/);
    try {
      await store.save(GOALS, 'kckern');
      throw new Error('expected save to reject');
    } catch (err) {
      expect(err.code).toBe('GOALS_WRITE_FAILED');
      expect(err.message).toContain('apps/health/goals');
      expect(err.message).toContain('kckern');
    }
  });
});

it('keeps existing goal extensions and clears omitted targets and optional lists', async () => {
  let saved = { ...GOALS, targetDate: '2030-01-01', macroGoals: { proteinG: 7 },
    watchMicros: [{ key: 'fiber', limit: 7, display: { color: 'a' } }], note: 'retain' };
  const user = {
    readStrictEntry: () => ({ found: true, value: saved }),
    writeAtomic: (key, value, username) => {
      expect([key, username]).toEqual(['apps/health/goals', 'person']);
      saved = value;
      return true;
    },
  };
  const store = new YamlHealthGoalsDatastore({ dataService: { user } });
  await store.save({ ...GOALS, watchMicros: [{ key: 'fiber', limit: 8 }] }, 'person');
  expect(saved).toEqual({ ...GOALS, note: 'retain', watchMicros: [{ key: 'fiber', limit: 8, display: { color: 'a' } }] });
  await store.save(GOALS, 'person');
  expect(saved).toEqual({ ...GOALS, note: 'retain' });
});

it('keeps newer annotations when the editor resubmits a stale full goals document', async () => {
  let saved = { ...GOALS, note: 'old', targetDate: '2030-01-01', maxWeeklyRateLbs: 2,
    macroGoals: { proteinG: 7 }, watchMicros: [
      { key: 'fiber', limit: 7, direction: 'floor', display: { color: 'old' } },
      { key: 'sugar', limit: 3, direction: 'ceiling' },
    ] };
  const user = {
    read: () => structuredClone(saved),
    readStrictEntry: () => ({ found: true, value: saved }),
    writeAtomic: (_key, value) => { saved = value; return true; },
  };
  const service = new BudgetService({
    goalsStore: new YamlHealthGoalsDatastore({ dataService: { user } }),
    healthStore: { getWorkoutsForRange: () => [] }, nutriListStore: {}, clock: Date, logger: {},
  });
  const form = await service.getGoals('person');
  saved.note = 'new';
  saved.watchMicros[0].display = { color: 'new' };
  const edits = {
    ...form, heightIn: 71, targetDate: null, maxWeeklyRateLbs: 3, macroGoals: { fatG: 4 },
    watchMicros: [{ ...form.watchMicros[0], limit: 8, direction: 'ceiling' }],
  };
  await service.setGoals('person', edits);
  expect(await service.getGoals('person')).toEqual({
    ...edits, note: 'new',
    watchMicros: [{ key: 'fiber', limit: 8, direction: 'ceiling', display: { color: 'new' } }],
  });
});

it('refuses a damaged goals file and writes only after repair', async () => {
  let entry = null, writes = 0;
  const user = {
    readStrictEntry: () => { if (entry === null) throw Error('private'); return entry; },
    read: () => null, write: () => { writes++; }, writeAtomic: () => { writes++; return true; },
  };
  const store = new YamlHealthGoalsDatastore({ dataService: { user } });
  for (const state of [null, ...[null, [], new Date(), 'x'].map(value => ({ found: true, value }))]) {
    entry = state;
    await expect(store.save(GOALS, 'person')).rejects.toMatchObject({ code: 'GOALS_WRITE_FAILED' });
  }
  expect(writes).toBe(0);
  entry = { found: false };
  await store.save(GOALS, 'person');
  expect(writes).toBe(1);
  user.writeAtomic = async () => false;
  await expect(store.save(GOALS, 'person')).rejects.toMatchObject({ code: 'GOALS_WRITE_FAILED' });
  await expect(new YamlHealthGoalsDatastore({ dataService: { user: {} } }).save(GOALS, 'person')).rejects.toThrow();
});

it('refuses to shadow an alternate goals file or replace a link on the data service path', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'goals-path-'));
  try {
    const dataService = new DataService({ configService: { getDataDir: () => root } });
    const store = new YamlHealthGoalsDatastore({ dataService });
    const file = dataService.user.resolvePath('apps/health/goals', 'person');
    const other = file.replace(/\.yml$/, '.yaml');
    const raw = 'note: retain\n';
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(other, raw);
    await expect(store.save(GOALS, 'person')).rejects.toMatchObject({ code: 'GOALS_WRITE_FAILED' });
    expect(fs.existsSync(file)).toBe(false);
    fs.writeFileSync(file, raw, { mode: 0o600 });
    await expect(store.save(GOALS, 'person')).rejects.toMatchObject({ code: 'GOALS_WRITE_FAILED' });
    expect(fs.readFileSync(file, 'utf8')).toBe(raw);
    expect(fs.readFileSync(other, 'utf8')).toBe(raw);
    fs.unlinkSync(other);
    fs.renameSync(file, file + '.original');
    fs.symlinkSync(file + '.original', file);
    await expect(store.save(GOALS, 'person')).rejects.toMatchObject({ code: 'GOALS_WRITE_FAILED' });
    expect(fs.readlinkSync(file)).toBe(file + '.original');
    expect(fs.readFileSync(file, 'utf8')).toBe(raw);
    fs.unlinkSync(file);
    fs.renameSync(file + '.original', file);
    await store.save(GOALS, 'person');
    expect(await store.load('person')).toEqual({ note: 'retain', ...GOALS });
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
