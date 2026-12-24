/**
 * The station has no chore that a member marks done and a parent approves. What
 * it has is the agenda, which says whose turn a job is, and the bank's admin
 * page, where a parent prepares a payment and then approves it.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import express from 'express';
import path from 'node:path';
import { ZONE, at, browserApi, copyOf, openHousehold, quiet } from '../../../_lib/demoStories.mjs';
import { createSeriesRuntime, fakeDirectory } from '../../../../__app_modules/household/agenda/server/testing/seriesRuntime.mjs';
import { createEconomyApi } from '../../../../__app_modules/money/economy/server/composition/economyApi.mjs';
import { PEOPLE } from '../../../../tools/config/demo/household/people.mjs';

const SATURDAY = '2026-12-26';
const PARENT = PEOPLE.keeper;
const JOB = 'Kitchen floor';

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
    prepare: (person, delta, reason) => call('api/v1/admin/economy/corrections/plan', { method: 'POST', body: { kind: 'adjust', person, currency: 'silver', delta, reason } }),
    approve: (id) => call(`api/v1/admin/economy/corrections/${id}/apply`, { method: 'POST', body: { confirm: true } }),
    entries: (person) => call(`api/v1/admin/economy/ledger?person=${person}&from=${SATURDAY}`),
    ledger: economy.market.ledger,
  };
}

/** Who the agenda gives each of Saturday's jobs to. */
async function turns({ dataDir, configService, householdId }) {
  const ids = configService.getHouseholdUsers(householdId);
  const { service } = createSeriesRuntime({ dir: path.join(dataDir, 'household'), directory: fakeDirectory(ids.map((id) => `user:${id}`)) });
  return service.table({ householdId: 'default', seriesId: 'saturday-jobs', from: SATURDAY, count: 1 });
}

export function choreStory(story) {
  beforeEach(() => { vi.useFakeTimers({ now: at('10:30', SATURDAY), toFake: ['Date'] }); });
  afterEach(() => { vi.useRealTimers(); });

  it('names whose job it is, and pays only them, once, when a parent approves it', async () => {
    const house = await copyOf(story.home);
    const [saturday] = (await turns(house)).columns;
    expect(saturday.date).toBe(SATURDAY);
    const doer = saturday.rows.find((row) => row.rowId === 'kitchen').item.input.replace('app:family-selector/', '');
    const others = [PEOPLE.giver, PEOPLE.saver, PEOPLE.littlest].filter((person) => person !== doer);
    expect(others).toHaveLength(2);

    const bank = openBank(house);
    const start = Object.fromEntries(await Promise.all([doer, ...others].map(async (person) => [person, await bank.silver(person)])));
    const entries = bank.ledger.transactions().length;
    const unpaid = async () => {
      for (const person of [doer, ...others]) expect(await bank.silver(person)).toBe(start[person]);
      expect(bank.ledger.transactions()).toHaveLength(entries);
    };

    // Nobody is paid by asking without signing in, or by a payment still waiting for its approval.
    await expect(openBank(house, null).prepare(doer, 2, JOB)).rejects.toMatchObject({ status: 401 });
    const forgotten = await bank.prepare(others[0], 2, 'Porch and bins');
    const payment = await bank.prepare(doer, 2, JOB);
    expect(payment).toMatchObject({ status: 'planned', actor: PARENT, reason: JOB });
    await unpaid();
    await expect(openBank(house, null).approve(payment.id)).rejects.toMatchObject({ status: 401 });
    await unpaid();

    // Approved, and approved again by a second tap. The other one, prepared before it, has to be looked at afresh.
    expect((await bank.approve(payment.id)).status).toBe('applied');
    await expect(bank.approve(payment.id)).rejects.toMatchObject({ status: 409, body: { code: 'BATCH_APPLIED' } });
    await expect(bank.approve(forgotten.id)).rejects.toMatchObject({ status: 409, body: { code: 'STALE_PREVIEW' } });

    // The balance, the bank's history and the ledger tell the same story, also after a restart.
    for (const station of [bank, openBank(await openHousehold(house))]) {
      expect(await station.silver(doer)).toBe(start[doer] + 2);
      for (const person of others) expect(await station.silver(person)).toBe(start[person]);
      expect(station.ledger.transactions()).toHaveLength(entries + 1);
      expect(station.ledger.integrity()).toEqual([]);
      const { items } = await station.entries(doer);
      expect(items.filter((row) => row.note === JOB)).toMatchObject([{ type: 'adjust', authorized_by: { kind: 'admin', person: PARENT, batch: payment.id } }]);
      const { history } = await station.bank(doer);
      expect(history[0].text).toContain(JOB);
      expect(history.filter((row) => row.text === history[0].text)).toHaveLength(1);
    }
  });
}
