import { vi } from 'vitest';
import { YnabAdapter } from "../../../../__app_modules/money/finance/server/adapters/YnabAdapter.mjs";
import manifest from "../../../../__app_modules/money/finance/server/adapters/ynab/manifest.mjs";

// Fixtures use the field names of YNAB's OpenAPI spec (TransactionDetail,
// SubTransaction, Account, Category). Amounts are milliunits.
const ACCOUNTS = [
  { id: 'acc-chk', name: 'Checking', type: 'checking', on_budget: true, closed: false, balance: 1523450, transfer_payee_id: 'payee-to-chk', deleted: false },
  { id: 'acc-sav', name: 'Savings', type: 'savings', on_budget: true, closed: false, balance: 10000000, transfer_payee_id: 'payee-to-sav', deleted: false },
  { id: 'acc-cc', name: 'Visa', type: 'creditCard', on_budget: true, closed: false, balance: -250990, transfer_payee_id: 'payee-to-cc', deleted: false },
  { id: 'acc-old', name: 'Old', type: 'checking', on_budget: true, closed: true, balance: 0, transfer_payee_id: 'payee-to-old', deleted: true },
];

const txn = (over) => ({
  memo: null, cleared: 'cleared', approved: true, flag_color: null,
  payee_id: 'p', category_id: 'c', transfer_account_id: null, transfer_transaction_id: null,
  deleted: false, subtransactions: [], ...over,
});

const TRANSACTIONS = [
  txn({ id: 't-grocery', date: '2026-12-03', amount: -84250, payee_name: 'Corner Market', category_name: 'Groceries', account_id: 'acc-chk', account_name: 'Checking' }),
  txn({ id: 't-pay', date: '2026-12-01', amount: 3200000, payee_name: 'Employer', category_name: 'Inflow: Ready to Assign', account_id: 'acc-chk', account_name: 'Checking' }),
  txn({ id: 't-refund', date: '2026-12-04', amount: 15000, payee_name: 'Corner Market', category_name: 'Groceries', account_id: 'acc-cc', account_name: 'Visa', cleared: 'uncleared' }),
  // A transfer appears once per account in YNAB.
  txn({ id: 't-xfer-out', date: '2026-12-05', amount: -500000, payee_name: 'Transfer : Savings', category_name: null, account_id: 'acc-chk', account_name: 'Checking', transfer_account_id: 'acc-sav', transfer_transaction_id: 't-xfer-in' }),
  txn({ id: 't-xfer-in', date: '2026-12-05', amount: 500000, payee_name: 'Transfer : Checking', category_name: null, account_id: 'acc-sav', account_name: 'Savings', transfer_account_id: 'acc-chk', transfer_transaction_id: 't-xfer-out' }),
  txn({
    id: 't-split', date: '2026-12-06', amount: -120000, payee_name: 'Big Box', category_name: 'Split (Multiple Categories)...', account_id: 'acc-cc', account_name: 'Visa',
    subtransactions: [
      { id: 's1', transaction_id: 't-split', amount: -70000, memo: 'food', payee_name: null, category_name: 'Groceries', transfer_account_id: null, deleted: false },
      { id: 's2', transaction_id: 't-split', amount: -50000, memo: null, payee_name: null, category_name: 'Household', transfer_account_id: null, deleted: false },
      { id: 's3', transaction_id: 't-split', amount: -1000, memo: null, payee_name: null, category_name: 'Gone', transfer_account_id: null, deleted: true },
    ]
  }),
  txn({ id: 't-deleted', date: '2026-12-07', amount: -1000, payee_name: 'X', category_name: 'Groceries', account_id: 'acc-chk', account_name: 'Checking', deleted: true }),
  txn({ id: 't-uncat', date: '2026-12-08', amount: -9990, payee_name: 'Mystery', category_name: 'Uncategorized', account_id: 'acc-chk', account_name: 'Checking' }),
];

const CATEGORIES = {
  category_groups: [
    { id: 'g1', name: 'Inflow', categories: [{ id: 'cat-rta', name: 'Inflow: Ready to Assign', deleted: false }] },
    { id: 'g2', name: 'Everyday', categories: [
      { id: 'cat-groc', name: 'Groceries', category_group_name: 'Everyday', deleted: false },
      { id: 'cat-house', name: 'Household', category_group_name: 'Everyday', deleted: false },
      { id: 'cat-dead', name: 'Dead', deleted: true },
    ] },
  ]
};

const ok = (data) => Promise.resolve({ status: 200, data: { data } });

describe('YnabAdapter', () => {
  let http;
  let logger;
  let adapter;

  beforeEach(() => {
    http = {
      get: vi.fn((url) => {
        if (url.includes('/accounts')) return ok({ accounts: ACCOUNTS, server_knowledge: 1 });
        if (url.includes('/categories')) return ok({ ...CATEGORIES, server_knowledge: 1 });
        if (url.includes('/transactions')) return ok({ transactions: TRANSACTIONS, server_knowledge: 1 });
        return Promise.reject(new Error(`unexpected ${url}`));
      }),
      post: vi.fn(() => ok({ transaction: { id: 'new' } })),
      put: vi.fn(() => ok({ transaction: { id: 'upd' } })),
      delete: vi.fn(() => ok({ transaction: { id: 'del' } })),
    };
    logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    adapter = new YnabAdapter(
      { token: 'tok', plan_id: 'plan-1', category_map: { 'Inflow: Ready to Assign': 'Income' } },
      { httpClient: http, logger }
    );
  });

  describe('construction', () => {
    test('requires a token and an http client', () => {
      expect(() => new YnabAdapter({}, { httpClient: http })).toThrow(/token/);
      expect(() => new YnabAdapter({ token: 't' }, {})).toThrow(/httpClient/);
    });

    test('defaults to the last-used plan and accepts the loader\'s accessToken spelling', () => {
      const a = new YnabAdapter({ accessToken: 't' }, { httpClient: http });
      expect(a.planId).toBe('last-used');
      expect(a.isConfigured()).toBe(true);
    });

    test('manifest registers ynab as a finance provider', async () => {
      expect(manifest).toMatchObject({ provider: 'ynab', capability: 'finance' });
      expect(manifest.configSchema.token.secret).toBe(true);
      const { default: Cls } = await manifest.adapter();
      expect(Cls).toBe(YnabAdapter);
    });
  });

  describe('requests', () => {
    test('calls the plan-scoped endpoint with a bearer token and the date range', async () => {
      await adapter.getTransactions({ startDate: '2026-12-01', endDate: '2026-12-31' });
      const [url, opts] = http.get.mock.calls[0];
      expect(url).toBe('https://api.ynab.com/v1/plans/plan-1/transactions?since_date=2026-12-01&until_date=2026-12-31');
      expect(opts.headers.Authorization).toBe('Bearer tok');
    });

    test('a 429 becomes a RATE_LIMITED error and is counted', async () => {
      http.get.mockRejectedValueOnce(Object.assign(new Error('Too Many Requests'), { status: 429 }));
      await expect(adapter.getAccounts()).rejects.toMatchObject({ code: 'RATE_LIMITED' });
      expect(adapter.getMetrics().totals.rateLimited).toBe(1);
    });

    test('a 401 becomes an AUTHENTICATION_ERROR', async () => {
      http.get.mockRejectedValueOnce(Object.assign(new Error('Unauthorized'), { status: 401 }));
      await expect(adapter.getAccounts()).rejects.toMatchObject({ code: 'AUTHENTICATION_ERROR' });
    });
  });

  describe('getAccounts', () => {
    test('converts milliunits and drops deleted accounts', async () => {
      const accounts = await adapter.getAccounts();
      expect(accounts.map(a => a.name)).toEqual(['Checking', 'Savings', 'Visa']);
      expect(accounts[0]).toMatchObject({ id: 'acc-chk', balance: 1523.45, onBudget: true });
      expect(accounts[2].balance).toBe(-250.99);
    });

    test('getAccountBalances maps YNAB account types to domain types', async () => {
      const balances = await adapter.getAccountBalances(['Visa', 'Savings']);
      expect(balances.map(b => [b.name, b.type, b.balance])).toEqual([
        ['Savings', 'savings', 10000],
        ['Visa', 'credit', -250.99],
      ]);
    });
  });

  describe('getTransactions: the raw shape the finance services read', () => {
    let records;
    const byId = (id) => records.find(r => r.id === id);

    beforeEach(async () => {
      records = await adapter.getTransactions({ startDate: '2026-12-01', endDate: '2026-12-31' });
    });

    test('an outflow is an expense with positive amount and expenseAmount', () => {
      expect(byId('t-grocery')).toMatchObject({
        date: '2026-12-03', description: 'Corner Market', amount: 84.25, expenseAmount: 84.25,
        type: 'expense', transactionType: 'expense', tagNames: ['Groceries'], tags: 'Groceries',
        accountId: 'acc-chk', accountName: 'Checking', status: 'cleared',
      });
    });

    test('an inflow is income with negative expenseAmount, and categoryMap renames its tag', () => {
      expect(byId('t-pay')).toMatchObject({ amount: 3200, expenseAmount: -3200, type: 'income', tagNames: ['Income'] });
    });

    test('a categorized inflow (a refund) credits its category', () => {
      expect(byId('t-refund')).toMatchObject({ amount: 15, expenseAmount: -15, tagNames: ['Groceries'], status: 'pending' });
    });

    test('a transfer is one record from the outflow leg, with both accounts', () => {
      expect(byId('t-xfer-in')).toBeUndefined();
      expect(byId('t-xfer-out')).toMatchObject({
        type: 'transfer', amount: 500, expenseAmount: 0, tagNames: [],
        fromAccount: { id: 'acc-chk', name: 'Checking' },
        toAccount: { id: 'acc-sav', name: 'Savings' },
      });
    });

    test('a split becomes one record per live line, inheriting payee and date', () => {
      expect(byId('t-split')).toBeUndefined();
      expect(byId('t-split:s1')).toMatchObject({ amount: 70, tagNames: ['Groceries'], description: 'Big Box', memo: 'food', date: '2026-12-06', accountName: 'Visa' });
      expect(byId('t-split:s2')).toMatchObject({ amount: 50, tagNames: ['Household'] });
      expect(byId('t-split:s3')).toBeUndefined();
      expect(byId('t-split:s1').ynab.parentId).toBe('t-split');
    });

    test('deleted transactions are dropped and Uncategorized has no tag', () => {
      expect(byId('t-deleted')).toBeUndefined();
      expect(byId('t-uncat').tagNames).toEqual([]);
    });

    test('newest first', () => {
      const dates = records.map(r => r.date);
      expect(dates).toEqual([...dates].sort().reverse());
    });
  });

  describe('filters', () => {
    test('accounts match by name or id, and a transfer counts for both accounts', async () => {
      const savings = await adapter.getTransactions({ startDate: '2026-12-01', endDate: '2026-12-31', accounts: ['Savings'] });
      expect(savings.map(r => r.id)).toEqual(['t-xfer-out']);
      const visa = await adapter.getTransactions({ startDate: '2026-12-01', endDate: '2026-12-31', accounts: ['acc-cc'] });
      expect(visa.map(r => r.id).sort()).toEqual(['t-refund', 't-split:s1', 't-split:s2']);
    });

    test('findByCategory returns Transaction entities for one tag', async () => {
      const found = await adapter.findByCategory('Groceries', '2026-12-01', '2026-12-31');
      expect(found.map(t => t.id).sort()).toEqual(['t-grocery', 't-refund', 't-split:s1']);
      expect(found[0].metadata.ynabId).toBeDefined();
    });

    test('records outside the range are dropped even if the server returns them', async () => {
      const inRange = await adapter.getTransactions({ startDate: '2026-12-05', endDate: '2026-12-06' });
      expect(inRange.map(r => r.date).every(d => d >= '2026-12-05' && d <= '2026-12-06')).toBe(true);
    });
  });

  describe('updateTransaction', () => {
    test('writes payee, memo and the category for the first tag, through categoryMap', async () => {
      await adapter.updateTransaction('t-pay', { description: 'Payroll', tags: ['Income'], memo: 'Dec' });
      const [url, body] = http.put.mock.calls[0];
      expect(url).toBe('https://api.ynab.com/v1/plans/plan-1/transactions/t-pay');
      expect(body).toEqual({ transaction: { payee_name: 'Payroll', memo: 'Dec', category_id: 'cat-rta' } });
    });

    test('accepts tags as a comma string and caches the category list', async () => {
      await adapter.updateTransaction('a', { tags: 'Household,Other' });
      await adapter.updateTransaction('b', { tags: 'Groceries' });
      expect(http.put.mock.calls.map(c => c[1].transaction.category_id)).toEqual(['cat-house', 'cat-groc']);
      expect(http.get.mock.calls.filter(c => c[0].includes('/categories'))).toHaveLength(1);
    });

    test('an unknown tag fails before writing', async () => {
      await expect(adapter.updateTransaction('a', { tags: ['Nope'] })).rejects.toMatchObject({ code: 'UNKNOWN_CATEGORY' });
      expect(http.put).not.toHaveBeenCalled();
    });

    test('a split line cannot be edited on its own', async () => {
      await expect(adapter.updateTransaction('t-split:s1', { tags: ['Groceries'] })).rejects.toMatchObject({ code: 'UNSUPPORTED_OPERATION' });
    });

    test('an empty patch writes nothing', async () => {
      expect(await adapter.updateTransaction('a', {})).toBeNull();
      expect(http.put).not.toHaveBeenCalled();
    });
  });

  describe('addTransaction', () => {
    test('an expense is a negative milliunit amount with payee and category', async () => {
      await adapter.addTransaction({ accountId: 'acc-chk', amount: 12.34, date: '2026-12-09', description: 'Cafe', tags: ['Groceries'], type: 'expense' });
      expect(http.post.mock.calls[0][1]).toEqual({ transaction: {
        account_id: 'acc-chk', date: '2026-12-09', amount: -12340, payee_name: 'Cafe', category_id: 'cat-groc', cleared: 'cleared', approved: true,
      } });
    });

    test('income is positive', async () => {
      await adapter.addTransaction({ accountId: 'acc-chk', amount: 100, date: '2026-12-09', type: 'income', tags: [] });
      expect(http.post.mock.calls[0][1].transaction.amount).toBe(100000);
    });

    test('a transfer pays the target account\'s transfer payee', async () => {
      await adapter.addTransaction({ fromAccountId: 'acc-chk', toAccountId: 'acc-sav', amount: 50, date: '2026-12-09', type: 'transfer', description: 'Move' });
      expect(http.post.mock.calls[0][1].transaction).toMatchObject({ account_id: 'acc-chk', amount: -50000, payee_id: 'payee-to-sav', memo: 'Move' });
    });

    test('a transfer without both accounts is refused', async () => {
      await expect(adapter.addTransaction({ toAccountId: 'acc-sav', amount: 1, date: '2026-12-09', type: 'transfer' }))
        .rejects.toMatchObject({ code: 'INVALID_TRANSFER' });
    });
  });

  describe('deleteTransaction', () => {
    test('deletes by id, but not a split line', async () => {
      await adapter.deleteTransaction('t-grocery');
      expect(http.delete.mock.calls[0][0]).toBe('https://api.ynab.com/v1/plans/plan-1/transactions/t-grocery');
      await expect(adapter.deleteTransaction('t-split:s1')).rejects.toMatchObject({ code: 'UNSUPPORTED_OPERATION' });
    });
  });
});
