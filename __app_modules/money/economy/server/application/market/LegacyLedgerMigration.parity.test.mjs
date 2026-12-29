// @vitest-environment node
// L18.1: pass markers keep their owner through the move, and the cutover
// check compares each person's records, not just their totals.
import { describe, it, expect } from 'vitest';
import path from 'node:path';
import { makeMarket } from '../../testing/marketTestkit.mjs';
import { LegacyLedgerMigration } from './LegacyLedgerMigration.mjs';
import { JournalEconomyDatastore } from '../../adapters/persistence/JournalEconomyDatastore.mjs';
import { YamlMarketStore } from '../../adapters/persistence/YamlMarketStore.mjs';
import { markerKey } from '../../domain/market/legacyMarkers.mjs';
import { walletId } from '../../domain/market/journal.mjs';

const earn = (u, id, at, delta, currency = 'silver') => ({ id, at, kind: 'earn', currency, delta, ref: `earn:${u}:${id}`, action: 'payout:x', source: 'payout' });
const pass = (u, id, at, extra = {}) => ({ id, at, kind: 'pass', currency: 'silver', delta: 0, ref: `pass:${u}:${at.slice(0, 10)}`, ...extra });

// Both people hold an entry `a` and a pass marker `d`: the same IDs.
const probe = (u) => [earn(u, 'a', '2026-11-01T10:00:00Z', 56), pass(u, 'd', '2026-11-03T10:00:00Z', { meta: { boughtBy: u } })];

function setup(entriesOf, { users = ['k1', 'k2'], config = {} } = {}) {
  const m = makeMarket({ mode: 'off', ...config });
  const legacy = { readAllTransactions: (u) => entriesOf(u), readWallet: () => ({}), writeWallet: () => ({}) };
  const mig = new LegacyLedgerMigration({ legacyDatastore: legacy, ledger: m.ledger, listUsers: () => users });
  const ds = new JournalEconomyDatastore({ legacy, ledger: m.ledger, hasUser: () => true });
  const ids = () => Object.fromEntries(users.map((u) => [u, ds.readAllTransactions(u).map((e) => e.id)]));
  return { m, mig, ds, ids, legacy };
}

describe('L18.1 pass markers keep their owner', () => {
  it('two people with the same marker ID both keep it after one apply, two applies and a later append', async () => {
    const { mig, ds, ids } = setup(probe);
    await mig.apply();
    expect(ids()).toEqual({ k1: ['a', 'd'], k2: ['a', 'd'] });
    await mig.apply();
    expect(ids()).toEqual({ k1: ['a', 'd'], k2: ['a', 'd'] });
    await ds.appendTransaction('k2', probe('k2')[1]);
    expect(ids()).toEqual({ k1: ['a', 'd'], k2: ['a', 'd'] });
    // Each marker still carries its own person's evidence.
    expect(ds.readAllTransactions('k1')[1].meta).toEqual({ boughtBy: 'k1' });
    expect(ds.readAllTransactions('k2')[1].meta).toEqual({ boughtBy: 'k2' });
  });

  it('an ordinary append of a marker never takes another person\'s marker of the same ID', async () => {
    const { ds, ids } = setup(() => []);
    await ds.appendTransaction('k1', pass('k1', 'm', '2026-11-04T10:00:00Z'));
    await ds.appendTransaction('k2', pass('k2', 'm', '2026-11-04T11:00:00Z'));
    expect(ids()).toEqual({ k1: ['m'], k2: ['m'] });
    // The same person appending the same marker again replaces it, once.
    await ds.appendTransaction('k2', pass('k2', 'm', '2026-11-04T11:00:00Z', { note: 'again' }));
    expect(ds.readAllTransactions('k2')).toHaveLength(1);
    expect(ds.readAllTransactions('k2')[0].note).toBe('again');
  });

  it('reads rows written under the old ID-only key, and a new apply restores the marker the old key lost', async () => {
    const { m, mig, ds, ids } = setup(probe);
    await mig.apply();
    // The state an older build left: one row under the bare ID, held by k1.
    await m.store.writeState('legacy-markers', { d: { userId: 'k1', txn: probe('k1')[1], seq: 1 } });
    expect(ids()).toEqual({ k1: ['a', 'd'], k2: ['a'] });
    const before = mig.plan();
    expect(before.users.find((u) => u.userId === 'k2').parity).toMatchObject({ ok: false, missing: ['d'] });
    expect(before.flagged).toEqual([{ key: 'd', reason: 'shared-id', holder: 'k1', claimants: ['k1', 'k2'] }]);
    expect(before.ready).toBe(false);
    await mig.apply();
    expect(ids()).toEqual({ k1: ['a', 'd'], k2: ['a', 'd'] });
    const state = m.store.readState('legacy-markers');
    expect(Object.keys(state).sort()).toEqual(['d', markerKey('k2', 'd')].sort()); // the old row is kept as it was
    expect(mig.plan().ready).toBe(true);
  });

  it('flags a marker row it cannot read instead of handing it to anyone', async () => {
    const { m, mig, ids } = setup(probe);
    await mig.apply();
    await m.store.updateState('legacy-markers', (s) => ({ ...s, stray: { txn: { id: 'zz', kind: 'pass', delta: 0 } }, other: { userId: 'k1', txn: { id: 'not-the-key' } } }));
    expect(ids()).toEqual({ k1: ['a', 'd'], k2: ['a', 'd'] });
    const plan = mig.plan();
    expect(plan.flagged).toEqual([
      { key: 'stray', reason: 'malformed' },
      { key: 'other', reason: 'malformed' },
    ]);
    expect(plan.ready).toBe(false);
  });
});

describe('L18.1 cutover needs each person\'s records to match', () => {
  it('equal balances with a missing marker is not ready; ready after the records match', async () => {
    const { m, mig } = setup(probe);
    expect(mig.plan().ready).toBe(false); // nothing moved yet
    await mig.apply();
    const plan = mig.plan();
    expect(plan.ready).toBe(true);
    for (const u of plan.users) expect(u.parity).toEqual({ ok: true, missing: [], changed: [], outOfOrder: [], later: 0 });
    // Lose one marker: the totals still agree, the records do not.
    await m.store.updateState('legacy-markers', (s) => { const { [markerKey('k2', 'd')]: _gone, ...rest } = s; return rest; });
    const broken = mig.plan();
    expect(broken.users.every((u) => u.differences.length === 0)).toBe(true);
    expect(broken.users.find((u) => u.userId === 'k2').parity).toMatchObject({ ok: false, missing: ['d'] });
    expect(broken.ready).toBe(false);
  });

  it('a record whose content changed on the way is reported', async () => {
    const { m, mig } = setup(probe);
    await mig.apply();
    await m.store.updateState('legacy-markers', (s) => ({ ...s, [markerKey('k1', 'd')]: { ...s[markerKey('k1', 'd')], txn: { ...s[markerKey('k1', 'd')].txn, meta: { boughtBy: 'someone-else' } } } }));
    expect(mig.plan().users.find((u) => u.userId === 'k1').parity).toMatchObject({ ok: false, changed: ['d'] });
  });

  it('keeps each person\'s order when people are moved one after another on different days', async () => {
    // k2's older entry lands in an earlier shard after k1's marker was written.
    const entries = {
      k1: [earn('k1', 'a1', '2026-11-05T10:00:00Z', 5), pass('k1', 'p1', '2026-11-05T11:00:00Z'), earn('k1', 'b1', '2026-11-06T10:00:00Z', 5)],
      k2: [pass('k2', 'p0', '2026-11-01T09:00:00Z'), earn('k2', 'a2', '2026-11-01T10:00:00Z', 5), earn('k2', 'b2', '2026-11-02T10:00:00Z', 5), pass('k2', 'p2', '2026-11-07T11:00:00Z')],
    };
    const { mig, ids } = setup((u) => entries[u]);
    await mig.apply();
    expect(ids()).toEqual({ k1: ['a1', 'p1', 'b1'], k2: ['p0', 'a2', 'b2', 'p2'] });
    expect(mig.plan().ready).toBe(true);
  });

  it('entries posted after the move count as later, not as a mismatch', async () => {
    const { mig, ds } = setup(probe);
    await mig.apply();
    await ds.appendTransaction('k1', earn('k1', 'new', '2026-11-25T10:00:00Z', 3));
    await ds.appendTransaction('k1', pass('k1', 'newpass', '2026-11-25T11:00:00Z'));
    expect(mig.plan().users.find((u) => u.userId === 'k1').parity).toEqual({ ok: true, missing: [], changed: [], outOfOrder: [], later: 2 });
  });

  it('an ID used twice in one person\'s ledger is reported and never counted as moved', async () => {
    const entries = { k1: [earn('k1', 'a', '2026-11-01T10:00:00Z', 5), earn('k1', 'a', '2026-11-02T10:00:00Z', 7)] };
    const { m, mig } = setup((u) => entries[u] || [], { users: ['k1'] });
    await mig.apply();
    const u = mig.plan().users[0];
    expect(u.duplicateIds).toEqual(['a']);
    expect(u.parity).toMatchObject({ ok: false, missing: ['a'] });
    expect(m.ledger.balance(walletId('k1', 'silver'))).toBe(5);
    expect(mig.plan().ready).toBe(false);
  });

  it('a balance pushed below zero moves as it is, with matching records', async () => {
    const entries = { k1: [earn('k1', 'a', '2026-11-01T10:00:00Z', 5), { id: 'b', at: '2026-11-02T10:00:00Z', kind: 'adjust', currency: 'silver', delta: -9, ref: 'adjust:k1:b' }, pass('k1', 'c', '2026-11-03T10:00:00Z')] };
    const { m, mig } = setup((u) => entries[u] || [], { users: ['k1'] });
    await mig.apply();
    expect(m.ledger.balance(walletId('k1', 'silver'))).toBe(-4);
    const u = mig.plan().users[0];
    expect(u).toMatchObject({ legacy: { silver: -4 }, journal: { silver: -4 }, differences: [] });
    expect(u.parity.ok).toBe(true);
  });
});

describe('L18.1 apply records completion only for a whole move', () => {
  it('refuses, and writes nothing, while any entry is in a currency the market does not configure', async () => {
    const entries = { k1: [earn('k1', 'a', '2026-11-01T10:00:00Z', 5), earn('k1', 'b', '2026-11-02T10:00:00Z', 2, 'gems')], k2: [earn('k2', 'c', '2026-11-01T10:00:00Z', 1)] };
    const { m, mig } = setup((u) => entries[u]);
    await expect(mig.apply()).rejects.toMatchObject({ code: 'UNMAPPED_CURRENCY', details: { unmapped: [{ userId: 'k1', currency: 'gems', entries: 1 }] } });
    expect(m.ledger.transactions()).toEqual([]);
    expect(mig.status()).toEqual({});
    expect(mig.plan().ready).toBe(false);
    // Once the currency is configured the same apply goes through.
    m.setConfig({ mode: 'off', currencies: { silver: { precision: 0 }, gold: { precision: 6 }, gems: { precision: 0 } } });
    await mig.apply();
    expect(mig.status()).toMatchObject({ verified: true });
    expect(m.ledger.balance(walletId('k1', 'gems'))).toBe(2);
  });

  it('a ledger that cannot be read strictly stops the apply before anything is written', async () => {
    let broken = true;
    const { m, mig } = setup((u) => { if (u === 'k2' && broken) throw Object.assign(new Error('cannot parse 2026-11-02.yml'), { code: 'CORRUPT_LEDGER' }); return probe(u); });
    await expect(mig.apply()).rejects.toMatchObject({ code: 'CORRUPT_LEDGER' });
    expect(() => mig.plan()).toThrow(/cannot parse/);
    expect(m.ledger.transactions()).toEqual([]);
    expect(m.store.readState('legacy-markers')).toEqual({});
    expect(mig.status()).toEqual({});
    broken = false;
    await mig.apply();
    expect(mig.plan().ready).toBe(true);
  });

  it('asks the per-user ledger for a strict read', async () => {
    const seen = [];
    const { mig } = setup(() => []);
    const strict = new LegacyLedgerMigration({ legacyDatastore: { readAllTransactions: (u, opts) => { seen.push(opts); return []; } }, ledger: makeMarket({ mode: 'off' }).ledger, listUsers: () => ['k1'] });
    strict.plan(); await strict.apply(); await mig.apply();
    expect(seen.every((o) => o?.strict === true)).toBe(true);
  });

  it('an apply interrupted part-way records no completion, and the retry finishes without doubling anything', async () => {
    const entries = {
      k1: [earn('k1', 'a', '2026-11-01T10:00:00Z', 5), pass('k1', 'p', '2026-11-01T11:00:00Z'), earn('k1', 'b', '2026-11-02T10:00:00Z', 6)],
      k2: [earn('k2', 'c', '2026-11-01T10:00:00Z', 1), pass('k2', 'p', '2026-11-01T11:00:00Z')],
    };
    const { m, mig, ids } = setup((u) => entries[u]);
    const post = m.ledger.post.bind(m.ledger);
    let calls = 0;
    m.ledger.post = async (...a) => { if (++calls === 2) throw new Error('disk full'); return post(...a); };
    await expect(mig.apply()).rejects.toThrow('disk full');
    expect(mig.status()).toEqual({});
    expect(mig.plan().ready).toBe(false);
    m.ledger.post = post;
    const report = await mig.apply();
    expect(report).toEqual([{ userId: 'k1', posted: 1, markers: 0 }, { userId: 'k2', posted: 1, markers: 1 }]);
    expect(ids()).toEqual({ k1: ['a', 'p', 'b'], k2: ['c', 'p'] });
    expect(m.ledger.balance(walletId('k1', 'silver'))).toBe(11);
    expect(mig.status()).toMatchObject({ verified: true });
    expect(mig.plan().ready).toBe(true);
  });
});

describe('L18.1 rollback', () => {
  it('the first apply keeps the journal and the markers as they were, together, and later postings are listed', async () => {
    const { m, mig, ds } = setup(probe, { config: { mode: 'live' } });
    // Before the move: a market posting and one marker already in the journal store.
    await m.fund('k1', 'gold', 2);
    await ds.appendTransaction('k1', pass('k1', 'early', '2026-11-20T10:00:00Z'));
    const journalBefore = m.store.readJournal();
    const markersBefore = m.store.readState('legacy-markers');
    await mig.apply();
    await mig.apply(); // a second apply never replaces the snapshot
    await ds.appendTransaction('k2', earn('k2', 'after', '2026-11-25T12:00:00Z', 4));
    await ds.appendTransaction('k2', pass('k2', 'after-pass', '2026-11-25T13:00:00Z'));

    const plan = mig.rollbackPlan();
    expect(plan.snapshot).toMatchObject({ name: 'pre-migration', transactions: 1, markers: 1 });
    expect(mig.status().snapshot).toEqual(plan.snapshot);
    expect(plan.moved).toEqual({ transactions: 2, markers: 2 });
    expect(plan.later.transactions.map((t) => t.ref)).toEqual(['legacy:k2:after']);
    expect(plan.later.markers).toEqual([{ userId: 'k2', id: 'after-pass' }]);

    // Putting the snapshot back gives the journal and markers of that one moment.
    const restored = new YamlMarketStore({ baseDir: path.join(m.dir, 'snapshots', 'pre-migration') });
    expect(restored.readJournal({ strict: true })).toEqual(journalBefore);
    expect(restored.readState('legacy-markers')).toEqual(markersBefore);
  });

  it('with nothing in the store before the move, the snapshot says so', async () => {
    const { mig } = setup(probe);
    expect(mig.rollbackPlan()).toEqual({ snapshot: null });
    await mig.apply();
    expect(mig.rollbackPlan().snapshot).toMatchObject({ transactions: 0, markers: 0 });
  });
});
