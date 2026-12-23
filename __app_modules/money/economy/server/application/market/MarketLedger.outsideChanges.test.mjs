import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { YamlMarketStore } from '../../adapters/persistence/YamlMarketStore.mjs';
import { houseId, walletId } from '../../domain/market/journal.mjs';
import { makeMarket } from '../../testing/marketTestkit.mjs';

const wallet = walletId('kid', 'silver');
const payout = (id, amount) => ({
  id, type: 'payout', ref: `outside:${id}`, at: '2026-11-25T19:00:00.000Z', authorized_by: { kind: 'system', job: 'other' },
  lines: [{ account: houseId('mint', 'silver'), delta: -amount }, { account: wallet, delta: amount, tranche: 'earned' }],
});
/** Another program adding to the same journal. */
const addOutside = (m, id, amount) => new YamlMarketStore({ baseDir: m.dir }).appendTransactions([payout(id, amount)]);

describe('a journal changed by another program', () => {
  it('shows coins that were added outside', async () => {
    const m = makeMarket();
    await m.fund('kid', 'silver', 5);
    expect(m.ledger.balance(wallet)).toBe(5);
    await addOutside(m, 'a', 3);
    expect(m.ledger.balance(wallet)).toBe(8);
    expect(m.ledger.findByRef('outside:a')).toBeTruthy();
  });

  it('notices a day file rewritten in place', async () => {
    const m = makeMarket();
    await addOutside(m, 'a', 3);
    await m.fund('kid', 'silver', 5);
    expect(m.ledger.balance(wallet)).toBe(8);
    const file = path.join(m.dir, 'journal', '2026-11-25.yml');
    const folder = path.dirname(file);
    const { mtimeMs } = fs.statSync(folder);
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replaceAll('delta: 3', 'delta: 4').replaceAll('delta: -3', 'delta: -4'));
    expect(fs.statSync(folder).mtimeMs).toBe(mtimeMs);
    expect(m.ledger.balance(wallet)).toBe(9);
  });

  it('does not read the journal again when only this ledger wrote', async () => {
    const m = makeMarket();
    await m.fund('kid', 'silver', 5);
    const read = vi.spyOn(m.store, 'readJournal');
    await m.fund('kid', 'silver', 2);
    expect(m.ledger.balance(wallet)).toBe(7);
    expect(read).not.toHaveBeenCalled();
  });

  it('looks at the files now and then for a read, and always before a posting', async () => {
    const m = makeMarket({}, { lookEveryMs: 60_000 });
    await m.fund('kid', 'silver', 5);
    m.ledger.balance(wallet);
    const look = vi.spyOn(m.store, 'journalVersion');
    for (let i = 0; i < 20; i += 1) m.ledger.balance(wallet);
    expect(look).not.toHaveBeenCalled();
    await addOutside(m, 'e', 3);
    const spend = { type: 'purchase', ref: 'spend:8', authorizedBy: { kind: 'system', job: 'test' },
      lines: [{ account: wallet, delta: -8, tranche: 'earned' }, { account: houseId('mint', 'silver'), delta: 8 }] };
    await m.ledger.post(spend, { check: (ledger) => { expect(ledger.balance(wallet)).toBe(8); } });
    expect(m.ledger.balance(wallet)).toBe(0);
  });

  it('counts coins that arrive from outside while a posting is under way', async () => {
    const m = makeMarket();
    await m.fund('kid', 'silver', 5);
    const append = m.store.appendTransactions.bind(m.store);
    vi.spyOn(m.store, 'appendTransactions').mockImplementationOnce(async (txns) => { await addOutsideNow(); return append(txns); });
    // The other program has its own lock, so it can land inside this ledger's.
    const addOutsideNow = async () => {
      const file = path.join(m.dir, 'journal', '2026-11-24.yml');
      fs.writeFileSync(file, JSON.stringify([payout('b', 4)]));
    };
    await m.fund('kid', 'silver', 1);
    expect(m.ledger.balance(wallet)).toBe(10);
  });

  it('posts an award once when it is tried again after an outside change', async () => {
    const m = makeMarket();
    const award = () => m.ledger.post({ type: 'payout', ref: 'award:1', authorizedBy: { kind: 'system', job: 'test' },
      lines: [{ account: houseId('mint', 'silver'), delta: -3 }, { account: wallet, delta: 3, tranche: 'earned' }] });
    await Promise.all([award(), addOutside(m, 'd', 1), award()]);
    expect((await award()).duplicate).toBe(true);
    expect(m.ledger.balance(wallet)).toBe(4);
    expect(m.store.readJournal({ strict: true }).map((t) => t.ref).sort()).toEqual(['award:1', 'outside:d']);
  });

  it('keeps the last good balances while a file cannot be read, then catches up', async () => {
    const m = makeMarket();
    await m.fund('kid', 'silver', 5);
    const file = path.join(m.dir, 'journal', '2026-11-24.yml');
    fs.writeFileSync(file, '- { half a li');
    expect(m.ledger.balance(wallet)).toBe(5);
    fs.renameSync(file, path.join(m.dir, 'half-written.yml'));
    await addOutside(m, 'c', 2);
    expect(m.ledger.balance(wallet)).toBe(7);
  });
});
