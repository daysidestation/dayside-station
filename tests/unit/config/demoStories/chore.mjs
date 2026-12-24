/** A child marks a job done, a parent approves it, and it is paid once. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import express from 'express';
import { TODAY, ZONE, at, browserApi, copyOf, openHousehold, quiet, runGenerator } from '../../../_lib/demoStories.mjs';
import { createEconomyApi } from '../../../../__app_modules/money/economy/server/composition/economyApi.mjs';
import { PEOPLE } from '../../../../tools/config/demo/household/people.mjs';

const PARENT = PEOPLE.keeper;
const CHILD = PEOPLE.giver;
const OTHERS = [PEOPLE.saver, PEOPLE.littlest];
const JOB = 'wash-pots';
const PAYS = 2;

/** The bank, with its admin page signed in as `parent`. */
function openBank({ configService, userService, householdId }, parent = PARENT) {
  const economy = createEconomyApi({ configService, timezone: ZONE, processTimezone: null, logger: quiet });
  economy.market.bind({ userService, listUsers: () => configService.getHouseholdUsers(householdId) });
  economy.market.bindAdmin({ earnRules: economy.earnRulesService, ledgerStore: () => 'journal' });
  // The sign-in in front of the admin page puts the parent on the request.
  const app = express().use(express.json()).use((req, _res, next) => { if (parent) req.user = { sub: parent }; next(); })
    .use('/api/v1/economy', economy.router).use('/api/v1/admin/economy', economy.market.adminRouter);
  const call = browserApi(app);
  const bank = (person) => call(`api/v1/economy/market/people/${person}/bank`);
  return {
    bank,
    silver: async (person) => (await bank(person)).balances.silver,
    job: async (person, id = JOB) => (await bank(person)).chores.items.find((item) => item.id === id),
    done: (person, id = JOB) => call(`api/v1/economy/market/people/${person}/chores/${id}/done`, { method: 'POST', body: {} }),
    waiting: () => call('api/v1/admin/economy/overview'),
    approve: (id) => call(`api/v1/admin/economy/waiting/approvals/${encodeURIComponent(id)}`, { method: 'POST', body: { approve: true } }),
    ledger: economy.market.ledger,
  };
}

export function choreStory(story) {
  beforeEach(() => { vi.useFakeTimers({ now: at('17:00'), toFake: ['Date'] }); });
  afterEach(() => { vi.useRealTimers(); });

  it('has jobs paid in past weeks, one that waits and one still to do', async () => {
    const bank = openBank(await copyOf(story.home));
    expect((await bank.bank(CHILD)).chores.mode).toBe('live');
    expect(await bank.job(CHILD)).toMatchObject({ state: 'to-do', title: 'Wash the pots', coins: PAYS });
    expect(await bank.job(PEOPLE.saver, 'feed-cat')).toMatchObject({ state: 'waiting' });
    const paid = bank.ledger.transactions().filter((txn) => String(txn.meta?.legacy?.ref).startsWith('chore:'));
    for (const person of [CHILD, ...OTHERS]) {
      const days = new Set(paid.map((txn) => txn.meta.legacy.ref.split(':')).filter(([, , who]) => who === person).map(([, , , day]) => day));
      expect(days.size, person).toBeGreaterThan(8);
      expect([...days].every((day) => day < TODAY), person).toBe(true);
    }
    expect(new Set(paid.map((txn) => txn.meta.legacy.ref)).size).toBe(paid.length);
    // What they earn is enough for the saver's jar and the shared pool.
    expect((await bank.bank(PEOPLE.saver)).deposits.length).toBeGreaterThan(0);
    expect((await bank.bank(PEOPLE.saver)).pools.length).toBeGreaterThan(0);
  });

  it('pays the child once when the parent approves, and nobody else', async () => {
    const house = await copyOf(story.home);
    const bank = openBank(house);
    const before = Object.fromEntries(await Promise.all([CHILD, ...OTHERS].map(async (person) => [person, await bank.silver(person)])));
    const entries = bank.ledger.transactions().length;

    await expect(bank.done(PEOPLE.saver)).rejects.toMatchObject({ status: 403 });
    await bank.done(CHILD);
    await bank.done(CHILD); // a second tap
    expect(await bank.job(CHILD)).toMatchObject({ state: 'waiting' });
    expect(bank.ledger.transactions()).toHaveLength(entries);
    const { approvals } = await bank.waiting();
    const [request] = approvals.filter((each) => each.person === CHILD);
    expect(approvals.filter((each) => each.person === CHILD)).toHaveLength(1);
    await expect(openBank(house, null).approve(request.id)).rejects.toMatchObject({ status: 401 });
    expect(bank.ledger.transactions()).toHaveLength(entries);

    await bank.approve(request.id);
    await expect(bank.approve(request.id)).rejects.toMatchObject({ status: 404 });

    const isPaidOnce = async (station) => {
      expect(await station.silver(CHILD)).toBe(before[CHILD] + PAYS);
      for (const person of OTHERS) expect(await station.silver(person)).toBe(before[person]);
      expect(station.ledger.transactions()).toHaveLength(entries + 1);
      expect(station.ledger.integrity()).toEqual([]);
      expect(await station.job(CHILD)).toMatchObject({ state: 'approved', paid: PAYS });
      expect((await station.bank(CHILD)).history[0].text).toContain('Wash the pots');
    };
    await isPaidOnce(bank);
    // Also after a restart, and after the demo refreshes itself while the server runs and before it starts.
    await isPaidOnce(openBank(await openHousehold(house)));
    vi.setSystemTime(at('17:20'));
    runGenerator(house, at('17:15'), ['--areas', 'household', '--server-running']);
    await isPaidOnce(openBank(await openHousehold(house)));
    runGenerator(house, at('17:20'), ['--areas', 'household']);
    await isPaidOnce(openBank(await openHousehold(house)));
  }, 60_000);
}
