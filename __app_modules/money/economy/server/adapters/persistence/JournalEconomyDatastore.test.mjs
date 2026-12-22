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
  return { ledger, service };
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
});
