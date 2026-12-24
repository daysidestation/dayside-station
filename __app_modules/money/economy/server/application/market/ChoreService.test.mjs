// @vitest-environment node
/** Chores over the real economy: its journal or per-user ledgers, approvals and config on disk. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createEconomyApi } from '../../composition/economyApi.mjs';
import { BASE_CONFIG } from '../../testing/marketTestkit.mjs';
import { walletId } from '../../domain/market/journal.mjs';

const logger = { info() {}, warn() {}, error() {}, debug() {}, child() { return this; } };
const ZONE = 'America/Los_Angeles';
const CHORES = [
  { id: 'set-table', title: 'Set the table', who: ['kid', 'other'], coins: 2 },
  { id: 'rake-leaves', title: 'Rake the leaves', who: ['kid'], days: ['sat'], coins: 5 },
  { id: 'feed-cat', title: 'Feed the cat', who: ['other'], coins: 1, approval: false },
];
const made = [];
afterEach(() => { for (const rt of made.splice(0)) rt.stop(); });

function house({ chores = CHORES, mode = 'live', ledger = 'journal', now = '2026-11-25T20:00:00Z', dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chores-')) } = {}) {
  const config = { ledger, mode, market: { ...BASE_CONFIG, parents: ['mom', 'dad'], ...(chores ? { chores } : {}) } };
  const clock = { now: new Date(now) };
  const people = ['kid', 'other', 'mom', 'dad'];
  const open = () => {
    const api = createEconomyApi({
      logger, clock: () => clock.now, timezone: ZONE, processTimezone: null,
      configService: {
        getHouseholdAppConfig: () => config, getHouseholdAppConfigPath: () => path.join(dir, 'config.yml'), reloadHouseholdAppConfig() {},
        getUserProfile: (id) => (people.includes(id) ? { display_name: id } : null), getUserDir: (id) => path.join(dir, id), getHouseholdPath: (rel) => path.join(dir, rel),
      },
    });
    api.market.bind({ userService: { getProfile: (id) => (people.includes(id) ? { display_name: id } : null) }, listUsers: () => people });
    made.push(api.market);
    const { market: { money, bank, store }, economyService } = api;
    const chore = api.market.chores;
    return {
      api, money, store, chore, economyService,
      done: (person, id, day = null) => chore.markDone({ person, chore: id, day }),
      decide: (id, approve = true, parent = 'mom', note = null) => money.decideApproval(id, { approve, parent, note }),
      waiting: () => money.approvals().map((a) => a.id),
      silver: async (person) => (await economyService.getBalance(person)).balance,
      entries: (person) => economyService.getHistory(person),
      job: (person, id) => chore.forPerson(person)?.items.find((c) => c.id === id),
      bank: (person) => bank.forPerson(person),
    };
  };
  return { ...open(), dir, config, clock, reopen: open };
}
const REF = 'chore:set-table:kid:2026-11-25';

describe.each(['journal', 'per-user'])('a chore on the %s ledger', (ledger) => {
  it('pays once after a grown-up says yes, and nobody else', async () => {
    const h = house({ ledger });
    expect(h.job('kid', 'set-table')).toEqual({ id: 'set-table', title: 'Set the table', coins: 2, day: '2026-11-25', needsApproval: true, state: 'to-do', paid: null, note: null });
    expect(await h.done('kid', 'set-table')).toEqual({ state: 'waiting' });
    expect(h.job('kid', 'set-table').state).toBe('waiting');
    expect(await h.silver('kid')).toBe(0);
    expect(await h.entries('kid')).toEqual([]);

    expect(await h.decide(REF)).toEqual({ state: 'approved' });
    await expect(h.decide(REF)).rejects.toMatchObject({ code: 'NO_APPROVAL' });
    await expect(h.decide(REF, false)).rejects.toMatchObject({ code: 'NO_APPROVAL' });
    expect(h.job('kid', 'set-table')).toMatchObject({ state: 'approved', paid: 2 });
    expect(await h.silver('kid')).toBe(2);
    expect(await h.entries('kid')).toMatchObject([{ ref: REF, delta: 2, currency: 'silver', meta: { chore: { title: 'Set the table' }, approvedBy: 'mom' } }]);
    expect(await h.silver('other')).toBe(0);
    expect(h.job('other', 'set-table').state).toBe('to-do');
  });

  it('pays once for a double tap and for two parents at the same moment', async () => {
    const h = house({ ledger });
    await Promise.all([h.done('kid', 'set-table'), h.done('kid', 'set-table')]);
    expect(h.waiting()).toEqual([REF]);
    const both = await Promise.allSettled([h.decide(REF, true, 'mom'), h.decide(REF, true, 'dad')]);
    expect(both.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(await h.done('kid', 'set-table')).toEqual({ state: 'approved' });
    expect(await h.silver('kid')).toBe(2);
    expect(await h.entries('kid')).toHaveLength(1);
  });

  it.each([
    ['approving again', async (h) => { expect(await h.decide(REF)).toEqual({ state: 'approved' }); }],
    ['sending it back', async (h) => { await expect(h.decide(REF, false)).rejects.toMatchObject({ code: 'ALREADY_PAID' }); }],
    ['only a restart', async (h) => { await h.chore.recover(); }],
  ])('pays once when the program stops between the payment and the saved state, then %s', async (_, next) => {
    const h = house({ ledger });
    await h.done('kid', 'set-table');
    const write = h.store.updateState.bind(h.store);
    vi.spyOn(h.store, 'updateState').mockImplementation((name, fn) => (name === 'approvals' ? Promise.reject(new Error('stopped')) : write(name, fn)));
    await expect(h.decide(REF)).rejects.toThrow('stopped');

    const after = h.reopen();
    expect(await after.silver('kid')).toBe(2);
    expect(after.waiting()).toEqual([REF]);
    await next(after);
    expect(after.job('kid', 'set-table')).toMatchObject({ state: 'approved', paid: 2 });
    expect(after.waiting()).toEqual([]);
    expect(await after.silver('kid')).toBe(2);
    expect(await after.entries('kid')).toHaveLength(1);
    expect(after.store.readState('approvals')[REF].decidedBy).toBe('mom');
  });

  it('pays nothing when it stops before the payment, and once when tried again', async () => {
    const h = house({ ledger });
    await h.done('kid', 'set-table');
    vi.spyOn(h.economyService, 'mint').mockRejectedValueOnce(new Error('disk full'));
    await expect(h.decide(REF)).rejects.toThrow('disk full');
    expect(await h.silver('kid')).toBe(0);
    expect(h.job('kid', 'set-table').state).toBe('waiting');
    const after = h.reopen();
    await after.chore.recover();
    expect(after.waiting()).toEqual([REF]);
    await after.decide(REF);
    expect(await after.silver('kid')).toBe(2);
  });
});

describe('who may do what', () => {
  it('a chore can only be done by the person it is for, on its day', async () => {
    const h = house();
    await expect(h.done('kid', 'feed-cat')).rejects.toMatchObject({ code: 'NOT_YOURS' });
    await expect(h.done('kid', 'rake-leaves')).rejects.toMatchObject({ code: 'NOT_TODAY' }); // a Wednesday
    await expect(h.done('kid', 'nothing')).rejects.toMatchObject({ code: 'NO_CHORE' });
    await expect(h.done('stranger', 'set-table')).rejects.toMatchObject({ code: 'UNKNOWN_PERSON' });
    expect(h.waiting()).toEqual([]);
  });

  it('nobody decides their own job', async () => {
    const h = house({ chores: [{ ...CHORES[0], who: ['kid', 'mom'] }] });
    await h.done('mom', 'set-table');
    const mine = 'chore:set-table:mom:2026-11-25';
    await expect(h.decide(mine, true, 'mom')).rejects.toMatchObject({ code: 'NOT_PARENT' });
    await expect(h.decide(mine, true, 'admin:mom')).rejects.toMatchObject({ code: 'NOT_PARENT' });
    expect(await h.decide(mine, true, 'dad')).toEqual({ state: 'approved' });
  });
});

it('a job sent back pays nothing, says why, and can be done again', async () => {
  const h = house();
  await h.done('kid', 'set-table');
  expect(await h.decide(REF, false, 'dad', 'The forks are missing')).toEqual({ state: 'declined' });
  expect(h.job('kid', 'set-table')).toMatchObject({ state: 'sent-back', note: 'The forks are missing' });
  expect(await h.silver('kid')).toBe(0);
  await h.done('kid', 'set-table');
  expect(h.job('kid', 'set-table')).toMatchObject({ state: 'waiting', note: null });
  await h.decide(REF);
  expect(await h.silver('kid')).toBe(2);
});

it('a chore that needs no approval pays when it is marked, once', async () => {
  const h = house();
  expect(await h.done('other', 'feed-cat')).toEqual({ state: 'approved' });
  await Promise.all([h.done('other', 'feed-cat'), h.done('other', 'feed-cat')]);
  expect(await h.silver('other')).toBe(1);
  expect(h.waiting()).toEqual([]);
});

it('a chore that needs no approval is finished by the next start when the payment was cut short', async () => {
  const h = house();
  vi.spyOn(h.economyService, 'mint').mockRejectedValueOnce(new Error('stopped'));
  await expect(h.done('other', 'feed-cat')).rejects.toThrow('stopped');
  const after = h.reopen();
  await after.chore.recover();
  await after.chore.recover();
  expect(await after.silver('other')).toBe(1);
  expect(after.job('other', 'feed-cat').state).toBe('approved');
});

describe('today', () => {
  it('is the household\'s day, not the UTC day', async () => {
    // Friday evening at home, already Saturday in UTC.
    const h = house({ now: '2026-11-28T04:30:00Z' });
    expect(h.job('kid', 'rake-leaves')).toBeUndefined();
    await h.done('kid', 'set-table');
    expect(h.waiting()).toEqual(['chore:set-table:kid:2026-11-27']);
    // Midnight at home.
    h.clock.now = new Date('2026-11-28T08:00:00Z');
    expect(h.job('kid', 'rake-leaves')).toMatchObject({ state: 'to-do', day: '2026-11-28' });
    const jobs = h.chore.forPerson('kid').items.map((c) => [c.id, c.day, c.state]);
    expect(jobs).toEqual([['set-table', '2026-11-28', 'to-do'], ['rake-leaves', '2026-11-28', 'to-do'], ['set-table', '2026-11-27', 'waiting']]);
  });

  it('a list left open over midnight does not mark the new day\'s job', async () => {
    const h = house({ now: '2026-11-28T07:59:00Z' });
    const { day } = h.chore.forPerson('kid');
    h.clock.now = new Date('2026-11-28T08:01:00Z');
    await expect(h.done('kid', 'set-table', day)).rejects.toMatchObject({ code: 'NOT_TODAY' });
    expect(h.waiting()).toEqual([]);
  });

  it('pays one job per day, and yesterday\'s can still be approved', async () => {
    const h = house();
    await h.done('kid', 'set-table');
    h.clock.now = new Date('2026-11-26T20:00:00Z');
    await h.done('kid', 'set-table');
    for (const id of h.waiting()) await h.decide(id);
    expect(await h.silver('kid')).toBe(4);
    expect((await h.entries('kid')).map((t) => t.ref).sort()).toEqual([REF, 'chore:set-table:kid:2026-11-26']);
  });
});

describe('modes', () => {
  it('off: no jobs, and nothing can be marked or approved', async () => {
    const h = house();
    await h.done('kid', 'set-table');
    h.config.mode = 'off';
    expect(h.chore.forPerson('kid')).toBeNull();
    expect((await h.bank('kid')).chores).toBeUndefined();
    await expect(h.done('kid', 'set-table')).rejects.toMatchObject({ code: 'CHORES_OFF' });
    await expect(h.decide(REF)).rejects.toMatchObject({ code: 'CHORES_OFF' });
    expect(h.waiting()).toEqual([REF]);
  });

  it('dry-run: the steps work, no coins move, and going live does not pay them later', async () => {
    const h = house({ mode: 'dry-run' });
    await h.done('kid', 'set-table');
    expect((await h.bank('kid')).chores.mode).toBe('dry-run');
    await h.decide(REF);
    expect(h.job('kid', 'set-table')).toMatchObject({ state: 'approved', paid: 0 });
    h.config.mode = 'live';
    await h.chore.recover();
    await h.done('kid', 'set-table');
    expect(await h.silver('kid')).toBe(0);
  });
});

it('the balance, the job and the activity say the same', async () => {
  const h = house();
  await h.done('kid', 'set-table');
  await h.decide(REF);
  const bank = await h.bank('kid');
  expect(bank.balances.silver).toBe(2);
  expect(bank.chores.items[0]).toMatchObject({ state: 'approved', paid: 2 });
  expect(bank.history).toMatchObject([{ what: 'Set the table', amounts: { silver: 2 } }]);
  expect(bank.statement.rows.earned).toEqual({ silver: 2 });
  const [entry] = h.api.market.ledger.transactions();
  expect(entry).toMatchObject({ authorized_by: { kind: 'parent', person: 'mom' }, lines: [{ delta: -2 }, { account: walletId('kid', 'silver'), delta: 2 }] });
  expect(JSON.stringify(await h.api.bankService.bank('kid'))).toContain('Set the table');
});

it('the price is the one the child was promised when marking it done', async () => {
  const h = house({ chores: structuredClone(CHORES) });
  await h.done('kid', 'set-table');
  h.config.market = { ...h.config.market, chores: [] };
  expect(h.chore.forPerson('kid').items).toMatchObject([{ id: 'set-table', state: 'waiting', coins: 2 }]);
  await h.decide(REF);
  expect(await h.silver('kid')).toBe(2);
});

it('forgets decided jobs after a while, never waiting ones', async () => {
  const h = house();
  await h.done('kid', 'set-table');
  await h.done('other', 'set-table');
  await h.decide(REF);
  h.clock.now = new Date('2027-02-01T20:00:00Z');
  await h.done('kid', 'set-table');
  expect(h.waiting().sort()).toEqual(['chore:set-table:kid:2027-02-01', 'chore:set-table:other:2026-11-25']);
  expect(Object.keys(h.store.readState('approvals'))).toHaveLength(2);
  expect(await h.silver('kid')).toBe(2);
});

it('a household without chores has nothing new anywhere', async () => {
  const h = house({ chores: null });
  expect(h.chore.forPerson('kid')).toBeNull();
  expect(Object.keys(await h.bank('kid'))).not.toContain('chores');
  await expect(h.done('kid', 'set-table')).rejects.toMatchObject({ code: 'NO_CHORE' });
  await h.chore.recover();
  expect(fs.existsSync(path.join(h.dir, 'apps/economy/market/state/approvals.yml'))).toBe(false);
  expect(h.api.market.ledger.transactions()).toEqual([]);
});
