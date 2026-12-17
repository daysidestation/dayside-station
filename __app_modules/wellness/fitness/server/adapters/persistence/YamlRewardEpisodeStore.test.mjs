import { it, expect, describe } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { YamlRewardEpisodeStore } from './YamlRewardEpisodeStore.mjs';

function setup() {
  const root = mkdtempSync(path.join(tmpdir(), 'reward-episodes-'));
  const configService = { getHouseholdPath: (rel) => path.join(root, rel) };
  const days = path.join(root, 'fitness/reward-episodes/days');
  mkdirSync(days, { recursive: true });
  return { root, days, store: new YamlRewardEpisodeStore({ configService }) };
}
const claim = (schoolDay) => ({
  childId: 'child-a', schoolDay, setId: 'set-1', episodeId: 'ep-1', title: 'T', thumbnail: '/t.jpg',
  duration: 1200, claimedAt: 1, periodEndsAt: 2, completedAt: null, forfeitedAt: null,
});

describe('YamlRewardEpisodeStore', () => {
  it('round-trips a day and returns empty claims for a missing day', async () => {
    const { root, store } = setup();
    try {
      expect(await store.loadDay({ householdId: 'h', schoolDay: '2026-12-16' })).toEqual({ schoolDay: '2026-12-16', claims: {} });
      const value = { schoolDay: '2026-12-16', claims: { 'child-a': claim('2026-12-16') } };
      await store.saveDay({ householdId: 'h', schoolDay: '2026-12-16', value });
      expect(await store.loadDay({ householdId: 'h', schoolDay: '2026-12-16' })).toEqual(value);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it('rejects a bad schoolDay and a wrong schema', async () => {
    const { root, days, store } = setup();
    try {
      await expect(store.loadDay({ householdId: 'h', schoolDay: '../x' })).rejects.toThrow(TypeError);
      writeFileSync(path.join(days, '2026-12-16.yml'), 'schema: wrong\n');
      await expect(store.loadDay({ householdId: 'h', schoolDay: '2026-12-16' })).rejects.toThrow(/Corrupt reward episode ledger/);
      writeFileSync(path.join(root, 'fitness/reward-episodes/progress.yml'), 'schema: wrong\n');
      await expect(store.loadProgress({ householdId: 'h' })).rejects.toThrow(/Corrupt reward episode ledger/);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it('recentDays lists newest first, honours limit, ignores other files', async () => {
    const { root, days, store } = setup();
    try {
      for (const d of ['2026-12-14', '2026-12-15', '2026-12-16']) {
        await store.saveDay({ householdId: 'h', schoolDay: d, value: { schoolDay: d, claims: { 'child-a': claim(d) } } });
      }
      writeFileSync(path.join(days, 'notes.yml'), 'x: 1\n');
      writeFileSync(path.join(days, '2026-12-17.yml.tmp'), 'x: 1\n');
      const two = await store.recentDays({ householdId: 'h' });
      expect(two.map((d) => d.schoolDay)).toEqual(['2026-12-16', '2026-12-15']);
      expect(two[0].claims['child-a'].childId).toBe('child-a');
      expect((await store.recentDays({ householdId: 'h', limit: 5 })).length).toBe(3);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it('recentDays on a missing directory returns []', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'reward-episodes-'));
    try {
      const store = new YamlRewardEpisodeStore({ configService: { getHouseholdPath: (rel) => path.join(root, rel) } });
      expect(await store.recentDays({ householdId: 'h' })).toEqual([]);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it('round-trips progress; missing is empty', async () => {
    const { root, store } = setup();
    try {
      expect(await store.loadProgress({ householdId: 'h' })).toEqual({ children: {} });
      const value = { children: { 'child-a': { 'set-1': ['ep-1', 'ep-2'] } } };
      await store.saveProgress({ householdId: 'h', value });
      expect(await store.loadProgress({ householdId: 'h' })).toEqual(value);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it('refuses to save a non-object claims/children (never overwrites with empty)', async () => {
    const { root, store } = setup();
    try {
      const good = { schoolDay: '2026-12-16', claims: { 'child-a': claim('2026-12-16') } };
      await store.saveDay({ householdId: 'h', schoolDay: '2026-12-16', value: good });
      for (const bad of [undefined, null, {}, { claims: null }, { claims: [] }, { claims: 'x' }]) {
        await expect(store.saveDay({ householdId: 'h', schoolDay: '2026-12-16', value: bad })).rejects.toThrow(TypeError);
      }
      expect(await store.loadDay({ householdId: 'h', schoolDay: '2026-12-16' })).toEqual(good);
      for (const bad of [undefined, {}, { children: null }, { children: [] }]) {
        await expect(store.saveProgress({ householdId: 'h', value: bad })).rejects.toThrow(TypeError);
      }
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it('treats an existing empty/whitespace file as corrupt, not missing', async () => {
    const { root, days, store } = setup();
    try {
      for (const body of ['', '  \n\n']) {
        writeFileSync(path.join(days, '2026-12-16.yml'), body);
        await expect(store.loadDay({ householdId: 'h', schoolDay: '2026-12-16' })).rejects.toThrow(/Corrupt reward episode ledger/);
        writeFileSync(path.join(root, 'fitness/reward-episodes/progress.yml'), body);
        await expect(store.loadProgress({ householdId: 'h' })).rejects.toThrow(/Corrupt reward episode ledger/);
      }
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it('rejects a day file whose schoolDay mismatches, and non-object claims/children', async () => {
    const { root, days, store } = setup();
    try {
      writeFileSync(path.join(days, '2026-12-16.yml'), 'schema: fitness.reward-episodes/v1\nschoolDay: "2026-12-15"\nclaims: {}\n');
      await expect(store.loadDay({ householdId: 'h', schoolDay: '2026-12-16' })).rejects.toThrow(/Corrupt reward episode ledger/);
      writeFileSync(path.join(days, '2026-12-16.yml'), 'schema: fitness.reward-episodes/v1\nschoolDay: "2026-12-16"\nclaims: [a]\n');
      await expect(store.loadDay({ householdId: 'h', schoolDay: '2026-12-16' })).rejects.toThrow(/Corrupt reward episode ledger/);
      writeFileSync(path.join(root, 'fitness/reward-episodes/progress.yml'), 'schema: fitness.reward-episode-progress/v1\nchildren: [a]\n');
      await expect(store.loadProgress({ householdId: 'h' })).rejects.toThrow(/Corrupt reward episode ledger/);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});
