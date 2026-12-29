/**
 * What every finance provider must do, whatever its own API looks like.
 *
 * `make(world)` builds a provider over an account book given in neutral facts:
 * accounts `{ id, name, balance }`, and rows `{ id, date, payee, amount, tag,
 * account, to }`, where `amount` is signed (money out is negative) and `to`
 * makes the row a transfer. A row with `lines` is one purchase split over tags.
 * `refuse: true` makes the service turn down every write.
 */
import assert from 'node:assert/strict';
import { FINANCE_PROVIDER_ROLES, IFinanceProvider } from '../IFinanceProvider.mjs';

const RANGE = { startDate: '2026-12-01', endDate: '2026-12-31' };
const world = (rows, extra = {}) => ({
  accounts: [{ id: 'a1', name: 'Checking', balance: 100.5 }, { id: 'a2', name: 'Savings', balance: 900 }],
  tags: ['Groceries', 'Household', 'Income'],
  rows, ...extra,
});
const grocery = { id: 'g', date: '2026-12-03', payee: 'Corner Market', amount: -84.25, tag: 'Groceries', account: 'a1' };
const pay = { id: 'p', date: '2026-12-01', payee: 'Employer', amount: 3200, tag: 'Income', account: 'a1' };
const transfer = { id: 't', date: '2026-12-05', payee: 'To savings', amount: -500, account: 'a1', to: 'a2' };
const split = {
  id: 's', date: '2026-12-06', payee: 'Big Box', account: 'a1',
  lines: [{ id: 's1', amount: -70, tag: 'Groceries' }, { id: 's2', amount: -50, tag: 'Household' }],
};
const only = (rows) => { assert.equal(rows.length, 1); return rows[0]; };

export const financeProviderContract = {
  'offers every operation of every role itself': async (make) => {
    const provider = await make(world([]));
    for (const name of Object.values(FINANCE_PROVIDER_ROLES).flat()) {
      assert.equal(typeof provider[name], 'function', name);
      assert.notEqual(provider[name], IFinanceProvider.prototype[name], `${name} is not implemented`);
    }
  },

  'money out: a positive amount and a positive expenseAmount': async (make) => {
    const row = only(await (await make(world([grocery]))).getTransactions(RANGE));
    assert.deepEqual([row.date, row.description, row.amount, row.expenseAmount, row.type, row.tagNames, row.accountName],
      ['2026-12-03', 'Corner Market', 84.25, 84.25, 'expense', ['Groceries'], 'Checking']);
  },

  'money in: a positive amount and a negative expenseAmount': async (make) => {
    const row = only(await (await make(world([pay]))).getTransactions(RANGE));
    assert.deepEqual([row.amount, row.expenseAmount, row.type], [3200, -3200, 'income']);
  },

  'a transfer is one record that spends nothing and names both accounts': async (make) => {
    const row = only(await (await make(world([transfer]))).getTransactions({ ...RANGE, accounts: ['Checking'] }));
    assert.deepEqual([row.amount, row.expenseAmount, row.type], [500, 0, 'transfer']);
    assert.deepEqual([row.fromAccount.name, row.toAccount.name], ['Checking', 'Savings']);
  },

  'a split is one record a tag, with its own ID': async (make) => {
    const rows = await (await make(world([split]))).getTransactions(RANGE);
    assert.deepEqual(rows.map((row) => [row.tagNames[0], row.amount, row.description]).sort(),
      [['Groceries', 70, 'Big Box'], ['Household', 50, 'Big Box']]);
    assert.equal(new Set(rows.map((row) => row.id)).size, 2);
  },

  'canUpdateTransaction tells beforehand which edits are refused': async (make) => {
    const provider = await make(world([grocery, split]));
    for (const { id } of await provider.getTransactions(RANGE)) {
      const edit = provider.updateTransaction(id, { description: 'Renamed' });
      if (provider.canUpdateTransaction(id)) await edit;
      else await assert.rejects(edit, { code: 'UNSUPPORTED_OPERATION' });
      const after = (await provider.getTransactions(RANGE)).find((row) => row.id === id);
      assert.equal(after.description === 'Renamed', provider.canUpdateTransaction(id));
    }
    const plain = only(await (await make(world([grocery]))).getTransactions(RANGE));
    assert.equal(provider.canUpdateTransaction(plain.id), true);
  },

  'an edit changes the name and the tag': async (make) => {
    const provider = await make(world([grocery]));
    const { id } = only(await provider.getTransactions(RANGE));
    await provider.updateTransaction(id, { description: 'Market', tags: 'Household' });
    const row = only(await provider.getTransactions(RANGE));
    assert.deepEqual([row.id, row.description, row.tagNames, row.amount], [id, 'Market', ['Household'], 84.25]);
  },

  'an edit or an addition the service turns down rejects': async (make) => {
    const provider = await make(world([grocery], { refuse: true }));
    const { id } = only(await provider.getTransactions(RANGE));
    await assert.rejects(provider.updateTransaction(id, { description: 'Market' }));
    await assert.rejects(provider.addTransaction({ accountId: 'a1', amount: 5, date: '2026-12-09', description: 'X', type: 'expense' }));
    assert.equal(only(await provider.getTransactions(RANGE)).description, 'Corner Market');
  },

  'an added expense, income and transfer read back with the right sign': async (make) => {
    const provider = await make(world([]));
    await provider.addTransaction({ accountId: 'a1', amount: 12.5, date: '2026-12-09', description: 'Rope', tags: ['Household'], type: 'expense' });
    await provider.addTransaction({ accountId: 'a1', amount: 40, date: '2026-12-08', description: 'Refund', type: 'income' });
    await provider.addTransaction({ fromAccountId: 'a1', toAccountId: 'a2', amount: 7, date: '2026-12-07', type: 'transfer' });
    const rows = await provider.getTransactions({ ...RANGE, accounts: ['Checking'] });
    assert.deepEqual(rows.map((row) => [row.type, row.amount, row.expenseAmount]),
      [['expense', 12.5, 12.5], ['income', 40, -40], ['transfer', 7, 0]]);
  },

  'a transfer without both accounts is refused and adds nothing': async (make) => {
    const provider = await make(world([]));
    await assert.rejects(provider.addTransaction({ accountId: 'a1', amount: 7, date: '2026-12-07', type: 'transfer' }), { code: 'INVALID_TRANSFER' });
    assert.deepEqual(await provider.getTransactions(RANGE), []);
  },

  'domain queries agree with the raw records on type, amount and tag': async (make) => {
    const provider = await make(world([grocery, pay]));
    const raw = await provider.getTransactions(RANGE);
    const entities = await provider.findInRange(RANGE.startDate, RANGE.endDate);
    assert.deepEqual(entities.map((e) => [e.id, e.type, e.amount, e.category]),
      raw.map((r) => [String(r.id), r.type, r.amount, r.tagNames[0]]));
    assert.equal(only(await provider.findByCategory('Groceries', RANGE.startDate, RANGE.endDate)).type, 'expense');
  },

  'accounts and balances give the same numbers': async (make) => {
    const provider = await make(world([]));
    assert.deepEqual((await provider.getAccounts()).map((a) => [a.name, a.balance]), [['Checking', 100.5], ['Savings', 900]]);
    assert.deepEqual((await provider.getAccountBalances(['Savings'])).map((a) => [a.name, a.balance]), [['Savings', 900]]);
  },
};
