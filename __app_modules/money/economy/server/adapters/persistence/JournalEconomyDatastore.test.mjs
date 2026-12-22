// @vitest-environment node
// Mints through EconomyService onto the household journal, under the currency
// tables a household may really have: the configured one, and ones that lag
// behind the code (gems still whole, pearls not listed).
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { YamlEconomyDatastore } from './YamlEconomyDatastore.mjs';
import { YamlMarketStore } from './YamlMarketStore.mjs';
import { JournalEconomyDatastore } from './JournalEconomyDatastore.mjs';
import { MarketLedger } from '../../application/market/MarketLedger.mjs';
import { EconomyService } from '../../application/EconomyService.mjs';
import { createTransaction } from '../../domain/index.mjs';
import { resolveMarketConfig } from '../../domain/market/config.mjs';

const KID = 'kid-a';
const REF = 'earn:kid-a:gem-chess:2027-01-04:on-time:gems';
let dir;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'econ-journal-')); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

function build(currencies) {
  const configService = { getUserProfile: (id) => (id === KID ? { id } : null), getUserDir: () => path.join(dir, KID) };
  const resolved = resolveMarketConfig({ mode: 'live', currencies: { silver: { precision: 0 }, gold: { precision: 6 }, ...currencies } });
  const ledger = new MarketLedger({ store: new YamlMarketStore({ baseDir: path.join(dir, 'market') }), getConfig: () => resolved });
  const datastore = new JournalEconomyDatastore({ legacy: new YamlEconomyDatastore({ configService }), ledger, hasUser: (id) => id === KID });
  const service = new EconomyService({ datastore, configProjection: { policy: () => ({}), hasUser: (id) => id === KID } });
  return { ledger, datastore, service };
}
const gems = (amount) => ({ currency: 'gems', amount, kind: 'prize', ref: REF });
const pearl = { currency: 'pearls', amount: 1, ref: 'earn:kid-a:pearl-book:2027-01-04:on-time:pearls' };

describe('JournalEconomyDatastore currency precision', () => {
  it('a shared gem and a pearl land exactly when both are configured', async () => {
    const { ledger, service } = build({ gems: { precision: 6 }, pearls: { precision: 0 } });
    expect(await service.mint(KID, gems(1 / 3))).toMatchObject({ minted: 0.333333 });
    expect(await service.mint(KID, gems(1 / 3))).toMatchObject({ minted: 0, duplicate: true });
    expect(await service.mint(KID, pearl)).toMatchObject({ minted: 1 });
    expect(ledger.balance('acct:kid-a:wallet:gems')).toBe(0.333333);
    expect(ledger.balance('acct:kid-a:wallet:pearls')).toBe(1);
    expect(await service.peekBalance(KID)).toEqual({ silver: 0, gold: 0, gems: 0.333333, pearls: 1 });
  });

  // 2/3 would otherwise round to a whole gem in the journal while the entry
  // read back says 0.666667.
  it.each([1 / 3, 0.5, 2 / 3, 1.5])('refuses %s gems while gems are configured whole, and writes nothing', async (amount) => {
    const { ledger, service } = build({ gems: { precision: 0 }, pearls: { precision: 0 } });
    await expect(service.mint(KID, gems(amount))).rejects.toMatchObject({ code: 'OFF_GRID', details: { currency: 'gems', precision: 0 } });
    expect(ledger.transactions()).toEqual([]);
    expect(await service.mint(KID, gems(1))).toMatchObject({ minted: 1 });
  });

  it('refuses a pearl when pearls are not configured, and writes nothing', async () => {
    const { ledger, service } = build({ gems: { precision: 6 } });
    await expect(service.mint(KID, pearl)).rejects.toMatchObject({ code: 'UNKNOWN_CURRENCY' });
    expect(ledger.transactions()).toEqual([]);
  });

  it('a reversed third pays again up to a half, exactly', async () => {
    const { ledger, service } = build({ gems: { precision: 6 }, pearls: { precision: 0 } });
    await service.mint(KID, gems(1 / 3));
    await service.adjust(KID, { currency: 'gems', delta: -1 / 3, source: 'admin', ref: `reverse:${REF}` });
    expect((await service.peekBalance(KID)).gems).toBe(0);
    expect(await service.mint(KID, gems(0.5))).toMatchObject({ minted: 0.5, paid: 0, balances: { gems: 0.5 } });
    expect(ledger.balance('acct:kid-a:wallet:gems')).toBe(0.5);
  });
});

// The config before anyone edits it: gems whole, pearls not listed.
describe('a household config that has not been updated yet', () => {
  const old = { gems: { precision: 0 } };
  const convert = (to, rate, over = {}) => ({ from: 'silver', to, rate, ref: 'week-close:kid-a:2027-01-04', ...over });

  it('whole gems, adjusts, silver → gold, balances and history all still work', async () => {
    const { ledger, service } = build(old);
    await service.mint(KID, { amount: 56, ref: 'earn:kid-a:korean:2027-01-04:on-time' });
    expect(await service.mint(KID, gems(1))).toMatchObject({ minted: 1 });
    expect(await service.mint(KID, gems(1))).toMatchObject({ minted: 0, duplicate: true });
    await service.adjust(KID, { delta: -6, source: 'admin', ref: 'adj:silver' });
    await service.adjust(KID, { currency: 'gems', delta: 2, source: 'admin', ref: 'adj:gems' });
    expect(await service.convert(KID, convert('gold', 0.11))).toMatchObject({ status: 'converted', spent: 50, got: 5.5 });
    const balances = { silver: 0, gold: 5.5, gems: 3, pearls: 0 };
    expect((await service.getBalance(KID)).balances).toEqual(balances);
    expect(ledger.balance('acct:kid-a:wallet:gold')).toBe(5.5);
    expect(ledger.balance('acct:kid-a:wallet:gems')).toBe(3);
    const history = await service.getHistory(KID);
    expect(history.map((t) => [t.kind, t.currency, t.delta]).reverse()).toEqual([
      ['earn', 'silver', 56], ['prize', 'gems', 1], ['adjust', 'silver', -6], ['adjust', 'gems', 2],
      ['convert', 'silver', -50], ['convert', 'gold', 5.5],
    ]);
  });

  it.each([
    ['part of a gem', 'gems', 'OFF_GRID'],
    ['pearls', 'pearls', 'UNKNOWN_CURRENCY'],
  ])('a conversion into %s is refused before the silver is touched, dry run or not', async (_label, to, code) => {
    const { ledger, service } = build(old);
    await service.mint(KID, { amount: 25, ref: 'earn:kid-a:korean:2027-01-04:on-time' });
    const before = { history: await service.getHistory(KID), wallet: await service.getBalance(KID), journal: structuredClone(ledger.transactions()) };
    for (const dryRun of [true, false]) {
      await expect(service.convert(KID, convert(to, 0.1, { dryRun }))).rejects.toMatchObject({ code });
      expect(await service.getHistory(KID)).toEqual(before.history);
      expect(await service.getBalance(KID)).toEqual(before.wallet);
      expect(ledger.transactions()).toEqual(before.journal);
    }
    expect(await service.convert(KID, convert('gold', 0.1))).toMatchObject({ status: 'converted', spent: 25, got: 2.5 });
  });

  it('a dry-run repair into a refused currency is refused like the real one', async () => {
    const { datastore, service } = build(old);
    await datastore.appendTransaction(KID, createTransaction({ id: 'txn_half', kind: 'convert', delta: -25, action: 'week-close', source: 'week-close',
      ref: 'week-close:kid-a:2027-01-04', at: '2027-01-10T23:30:00.000Z', meta: { from: 'silver', to: 'gems', rate: 0.1, spent: 25, got: 2.5 } }));
    for (const dryRun of [true, false]) {
      await expect(service.convert(KID, convert('gems', 0.1, { dryRun }))).rejects.toMatchObject({ code: 'OFF_GRID' });
    }
  });
});
