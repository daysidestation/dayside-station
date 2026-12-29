// @vitest-environment node
// The legacy move keeps each per-user entry's own ID, so two people can hold
// journal transactions with the same ID. The ref is the unique key.
import { describe, it, expect } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createMarketRouter } from '../../api/market.mjs';
import { makeMarket } from '../../testing/marketTestkit.mjs';
import { LegacyLedgerMigration } from './LegacyLedgerMigration.mjs';
import { CorrectionsService } from '../admin/CorrectionsService.mjs';
import { EconomyAdminReadModel, weeklySilverMeans } from '../admin/EconomyAdminReadModel.mjs';
import { journalWeekPaid } from '../admin/weekPaid.mjs';
import { walletId } from '../../domain/market/journal.mjs';

const MONDAY = '2026-11-23';
const ID = 'txn_same';
const entry = (person, delta) => ({ id: ID, at: `${MONDAY}T18:00:00.000Z`, kind: 'earn', currency: 'silver', delta,
  action: 'payout:reading', source: 'payout', ref: `earn:${person}:reading:${MONDAY}:on-time`, ruleId: 'reading' });
const ledgers = { 'kid-one': [entry('kid-one', 5)], 'kid-two': [entry('kid-two', 9)] };
const auth = { authorizedBy: { kind: 'admin', person: 'grown-up' } };

async function migrated() {
  const m = makeMarket();
  await new LegacyLedgerMigration({ ledger: m.ledger, listUsers: () => Object.keys(ledgers),
    legacyDatastore: { readAllTransactions: (id) => ledgers[id] } }).apply();
  const bal = (p) => m.ledger.balance(walletId(p, 'silver'));
  let n = 0;
  const corrections = new CorrectionsService({ ledger: m.ledger, people: { list: async () => [] }, closeRate: () => 0.1,
    newId: () => `b${++n}`, logger: { info() {}, warn() {} }, ledgerStore: () => 'journal' });
  const paid = journalWeekPaid({ ledger: m.ledger, studyDayFor: (ms) => new Date(ms).toISOString().slice(0, 10) });
  const read = new EconomyAdminReadModel({ ledger: m.ledger, market: m.market, bank: {}, jobs: {}, facts: {}, calendar: {} });
  return { ...m, bal, corrections, paid, read };
}

describe('two people hold transactions with the same ID after the legacy move', () => {
  it('the move really posts both under one ID, each under its own ref', async () => {
    const t = await migrated();
    expect(t.ledger.transactions().map((x) => [x.id, x.ref])).toEqual([[ID, `legacy:kid-one:${ID}`], [ID, `legacy:kid-two:${ID}`]]);
  });

  it('an ID alone is refused as ambiguous, and nothing is written', async () => {
    const t = await migrated();
    await expect(t.ledger.reverse(ID, auth)).rejects.toMatchObject({ code: 'AMBIGUOUS_TXN' });
    await expect(t.corrections.plan({ kind: 'reverse', actor: 'grown-up', txnId: ID })).rejects.toMatchObject({ code: 'AMBIGUOUS_TXN' });
    expect(() => t.read.transaction(ID)).toThrow(expect.objectContaining({ code: 'AMBIGUOUS_TXN' }));
    expect(t.ledger.transactions()).toHaveLength(2);
    expect([t.bal('kid-one'), t.bal('kid-two')]).toEqual([5, 9]);
  });

  it('the person or the ref picks one; a person or ref that does not hold the ID is unknown', async () => {
    const t = await migrated();
    expect(t.read.transaction(ID, { person: 'kid-two' }).ref).toBe(`legacy:kid-two:${ID}`);
    expect(t.read.transaction(ID, { ref: `legacy:kid-one:${ID}` }).ref).toBe(`legacy:kid-one:${ID}`);
    expect(() => t.read.transaction(ID, { person: 'kid-three' })).toThrow(expect.objectContaining({ code: 'UNKNOWN_TXN' }));
    await t.ledger.reverse(ID, { ...auth, person: 'kid-two' });
    expect([t.bal('kid-one'), t.bal('kid-two')]).toEqual([5, 0]);
    await t.ledger.reverse(ID, { ...auth, ref: `legacy:kid-one:${ID}` });
    expect([t.bal('kid-one'), t.bal('kid-two')]).toEqual([0, 0]);
  });

  it('one person\'s reversal does not count against the other', async () => {
    const t = await migrated();
    expect([(await t.paid('kid-one', MONDAY)).silver, (await t.paid('kid-two', MONDAY)).silver]).toEqual([5, 9]);
    await t.ledger.reverse(ID, { ...auth, person: 'kid-two' });
    expect([(await t.paid('kid-one', MONDAY)).silver, (await t.paid('kid-two', MONDAY)).silver]).toEqual([5, 0]);
    expect([...weeklySilverMeans(t.ledger.transactions(), '2026-12-02')]).toEqual([['kid-one', 1.25]]);
  });

  it('a correction reverses the named one, remembers which, and undo puts it back', async () => {
    const t = await migrated();
    const plan = await t.corrections.plan({ kind: 'reverse', actor: 'grown-up', txnId: ID, person: 'kid-two' });
    expect(plan).toMatchObject({ txnId: ID, txnRef: `legacy:kid-two:${ID}`, people: [{ person: 'kid-two' }] });
    await t.corrections.apply({ id: plan.id, actor: 'grown-up' });
    expect([t.bal('kid-one'), t.bal('kid-two')]).toEqual([5, 0]);
    // The other person's transaction of that ID is still reversible; this one is not.
    await expect(t.corrections.plan({ kind: 'reverse', actor: 'grown-up', txnId: ID, person: 'kid-two' })).rejects.toMatchObject({ code: 'ALREADY_REVERSED' });
    await expect(t.corrections.plan({ kind: 'reverse', actor: 'grown-up', txnId: ID, person: 'kid-one' })).resolves.toMatchObject({ people: [{ person: 'kid-one' }] });
    await t.corrections.undo({ id: plan.id, actor: 'grown-up' });
    expect([t.bal('kid-one'), t.bal('kid-two')]).toEqual([5, 9]);
  });

  it('the parent route answers 409 with the refs, then reverses the one the body names', async () => {
    const t = await migrated();
    const app = express().use(express.json()).use(createMarketRouter({ ledger: t.ledger, market: t.market, money: t.money,
      savings: t.savings, intents: {}, bank: {}, jobs: {}, approverCheck: async () => 'grown-up' }));
    const refused = await request(app).post(`/parent/reverse/${ID}`).send({ parentIntentId: 'i1' }).expect(409);
    expect(refused.body).toMatchObject({ code: 'AMBIGUOUS_TXN', refs: [`legacy:kid-one:${ID}`, `legacy:kid-two:${ID}`] });
    await request(app).post(`/parent/reverse/${ID}`).send({ parentIntentId: 'i1', person: 'kid-two' }).expect(200);
    expect([t.bal('kid-one'), t.bal('kid-two')]).toEqual([5, 0]);
  });
});
