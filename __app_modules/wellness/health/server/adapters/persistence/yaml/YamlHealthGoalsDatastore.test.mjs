import { describe, it, expect } from 'vitest';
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
