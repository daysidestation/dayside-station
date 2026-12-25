// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { seedFinance } from '../../../tools/config/demo/finance.mjs';
import { YamlFinanceDatastore } from '../../../__app_modules/money/finance/server/adapters/persistence/YamlFinanceDatastore.mjs';
import { snapshotTree } from '../../_lib/demoHousehold.mjs';

const TODAY = '2026-12-22';
let work;
beforeAll(() => { work = fs.mkdtempSync(path.join(os.tmpdir(), 'demo-finance-')); });
afterAll(() => { vi.useRealTimers(); fs.rmSync(work, { recursive: true, force: true }); });

/** One demo household whose clock the test moves; the budget code reads the same clock. */
function household(name) {
  const dataDir = path.join(work, name);
  const store = new YamlFinanceDatastore({ configService: { getHouseholdPath: (relative) => path.join(dataDir, 'household', relative) } });
  const run = async (time, more = {}) => {
    const now = new Date(time + ':00-05:00');
    vi.useFakeTimers({ now, toFake: ['Date'] });
    try {
      return await seedFinance({ dataDir, today: time.slice(0, 10), now, seed: 'test', timeZone: 'America/New_York', ...more });
    } finally { vi.useRealTimers(); }
  };
  const on = (date) => (store.getTransactions(`${date.slice(0, 4)}-01-01`) || []).filter((row) => row.date === date);
  return { dataDir, store, run, on };
}

describe('the demo finances', () => {
  it('follow the clock: today fills up as the day goes on', async () => {
    const live = household('live');
    await live.run(`${TODAY}T07:00`);
    expect(live.on(TODAY)).toEqual([]);
    expect(live.on('2026-12-21').length).toBeGreaterThan(1);
    await live.run(`${TODAY}T13:00`);
    const noon = live.on(TODAY);
    expect(noon.map((row) => row.description)).toContain('Corner Bakery');
    const files = snapshotTree(live.dataDir);
    expect(await live.run(`${TODAY}T13:10`)).toEqual({ transactions: 0 });
    const finance = (tree) => Object.fromEntries(Object.entries(tree).filter(([file]) => file.startsWith('household/finance')));
    expect(finance(snapshotTree(live.dataDir))).toEqual(finance(files));
    await live.run(`${TODAY}T21:00`);
    const evening = live.on(TODAY);
    expect(evening.slice(0, noon.length)).toEqual(noon);
    expect(evening.length).toBeGreaterThan(noon.length);

    const once = household('once');
    await once.run(`${TODAY}T21:00`);
    expect(finance(snapshotTree(once.dataDir))).toEqual(finance(snapshotTree(live.dataDir)));

    await live.run('2026-12-24T21:00');
    expect(live.on('2026-12-23').length).toBeGreaterThan(0);
    expect(live.on('2026-12-24').length).toBeGreaterThan(0);
    const ids = live.store.getTransactions('2026-01-01').map((row) => row.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('keep what a visitor added, changed or deleted', async () => {
    const home = household('visitor');
    await home.run(`${TODAY}T13:00`);
    const rows = home.store.getTransactions('2026-01-01');
    const [gone, renamed] = rows.slice(-2);
    const mine = { ...renamed, id: 1, description: 'A kite', amount: 12 };
    home.store.saveTransactions('2026-01-01', [...rows.slice(0, -2), { ...renamed, description: 'Renamed' }, mine]);
    const settings = home.store.getBudgetConfig();
    settings.budget[1].dayToDay.amount = 3000;
    home.store.saveBudgetConfig(settings);
    await home.run('2026-12-23T21:00');
    const after = new Map(home.store.getTransactions('2026-01-01').map((row) => [row.id, row.description]));
    expect([after.get(1), after.get(renamed.id), after.has(gone.id)]).toEqual(['A kite', 'Renamed', false]);
    expect(home.store.getBudgetConfig().budget[1].dayToDay.amount).toBe(3000);
  });

  it('stay close to the budget, and start a new one with the new year', async () => {
    const home = household('new-year');
    await home.run('2026-12-31T21:00');
    const { budgets } = home.store.getCompiledFinances();
    const months = Object.values(budgets['2026-01-01'].monthlyBudget);
    expect(months).toHaveLength(12);
    for (const month of months) {
      expect(month.income).toBeGreaterThan(5000);
      expect(month.dayToDaySpending).toBeGreaterThan(1800);
      expect(month.dayToDaySpending).toBeLessThan(3000);
      expect(month.monthlyCategories.Unbudgeted).toBeUndefined();
    }
    // Moving money between accounts is neither income nor spending.
    const { transferTransactions } = budgets['2026-01-01'];
    expect(transferTransactions.transactions.length).toBeGreaterThan(24);
    for (const row of transferTransactions.transactions) expect(row.fromAccount.name).not.toBe(row.toAccount.name);
    const owed = home.store.getAccountBalances().at(-1).balance;
    await home.run('2027-01-01T05:00');
    expect(Object.keys(home.store.getCompiledFinances().budgets)).toContain('2027-01-01');
    await home.run('2027-01-01T08:00');
    expect(home.on('2027-01-01').map((row) => row.tags)).toContain('Mortgage');
    expect(home.store.getAccountBalances().at(-1).balance).toBeGreaterThan(owed);
  });

  it('write nothing on a dry run', async () => {
    const dry = household('dry');
    expect((await dry.run(`${TODAY}T21:00`, { dryRun: true })).transactions).toBeGreaterThan(1000);
    expect(fs.existsSync(dry.dataDir)).toBe(false);
  });
});
