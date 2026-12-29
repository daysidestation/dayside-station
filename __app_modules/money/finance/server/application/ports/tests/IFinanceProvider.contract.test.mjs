import { expect, it } from 'vitest';
import { brokenRules, describePortContract } from '../../../../../../../tests/_lib/portContract.mjs';
import { BuxferAdapter } from '../../../adapters/BuxferAdapter.mjs';
import { YnabAdapter } from '../../../adapters/YnabAdapter.mjs';
import { financeProviderContract } from './IFinanceProvider.contract.mjs';
import { InMemoryFinanceProvider } from './InMemoryFinanceProvider.mjs';

const logger = { debug() {}, info() {}, warn() {}, error() {} };
const params = (url) => Object.fromEntries(new URL(url).searchParams);

/** Buxfer's side: records already in Finance's shape. It has no splits, so each line is a row of its own. */
function buxfer({ accounts, rows, refuse = false }) {
  const named = (id) => ({ id, name: accounts.find((a) => a.id === id)?.name });
  const record = ({ id, date, payee, amount, tag, account, to }) => {
    const type = to ? 'transfer' : amount < 0 ? 'expense' : 'income';
    return {
      id, date, description: payee, amount: Math.abs(amount), expenseAmount: to ? 0 : -amount, type, transactionType: type,
      tagNames: tag ? [tag] : [], tags: tag || '', accountId: account, accountName: named(account).name, status: 'cleared',
      ...(to && { fromAccount: named(account), toAccount: named(to) }),
    };
  };
  const book = rows.flatMap((row) => (row.lines ? row.lines.map((line) => record({ ...row, ...line })) : [record(row)]));
  const answer = (response) => ({ data: { response } });
  return new BuxferAdapter({ email: 'sam@example.test', password: 'x' }, { logger, httpClient: {
    get: async (url) => {
      if (url.includes('/accounts?')) return answer({ accounts });
      const { page, accountName, startDate, endDate, tagName } = params(url);
      return answer({ transactions: page !== '1' ? [] : structuredClone(book.filter((row) => row.accountName === accountName
        && row.date >= startDate && row.date <= endDate && (!tagName || row.tagNames.includes(tagName)))) });
    },
    post: async (url, body) => {
      if (url.includes('/login')) return answer({ token: 't' });
      if (refuse) return answer({ status: 'ERROR: not allowed' });
      if (url.includes('/transaction_edit')) {
        const row = book.find((entry) => entry.id === body.id);
        if (body.description) row.description = body.description;
        if (body.tags) Object.assign(row, { tags: body.tags, tagNames: body.tags.split(',') });
        return answer(structuredClone(row));
      }
      const size = Math.abs(body.amount);
      const row = record({
        id: `new-${book.length}`, date: body.date, payee: body.description, tag: body.tags, account: body.accountId ?? body.fromAccountId,
        amount: body.type === 'income' ? size : -size, to: body.toAccountId,
      });
      book.push(row);
      return answer(structuredClone(row));
    },
  } });
}

/** YNAB's side: signed milliunits, categories by ID, a transfer in each account, splits as sub-lines. */
function ynab({ accounts, tags, rows, refuse = false }) {
  const milli = (units) => Math.round(units * 1000);
  const accountName = (id) => accounts.find((a) => a.id === id)?.name;
  const base = ({ id, date, payee, account }) => ({
    id, date, payee_name: payee ?? null, memo: null, account_id: account, account_name: accountName(account), category_name: null,
    transfer_account_id: null, cleared: 'cleared', approved: true, deleted: false, subtransactions: [],
  });
  const native = (row) => {
    if (row.to) return [
      { ...base(row), amount: milli(row.amount), transfer_account_id: row.to },
      { ...base({ ...row, id: `${row.id}-in`, account: row.to }), amount: -milli(row.amount), transfer_account_id: row.account },
    ];
    if (row.lines) return [{
      ...base(row), amount: milli(row.lines.reduce((sum, line) => sum + line.amount, 0)), category_name: 'Split (Multiple Categories)...',
      subtransactions: row.lines.map((line) => ({ id: line.id, amount: milli(line.amount), category_name: line.tag, payee_name: null, transfer_account_id: null, deleted: false })),
    }];
    return [{ ...base(row), amount: milli(row.amount), category_name: row.tag ?? null }];
  };
  const book = rows.flatMap(native);
  const answer = (data) => ({ status: 200, data: { data } });
  const turnDown = () => { throw Object.assign(new Error('Bad request'), { status: 400 }); };
  return new YnabAdapter({ token: 't' }, { logger, httpClient: {
    get: async (url) => {
      if (url.includes('/accounts')) return answer({ accounts: accounts.map((a) => ({ id: a.id, name: a.name, type: 'checking', balance: milli(a.balance), transfer_payee_id: `to-${a.id}` })) });
      if (url.includes('/categories')) return answer({ category_groups: [{ categories: tags.map((name) => ({ id: `c-${name}`, name })) }] });
      return answer({ transactions: structuredClone(book) });
    },
    put: async (url, { transaction }) => {
      if (refuse) turnDown();
      const row = book.find((entry) => url.endsWith(`/${entry.id}`));
      if (transaction.payee_name) row.payee_name = transaction.payee_name;
      if (transaction.category_id) row.category_name = transaction.category_id.slice(2);
      return answer({ transaction: row });
    },
    post: async (_url, { transaction }) => {
      if (refuse) turnDown();
      book.push(...native({
        id: `new-${book.length}`, date: transaction.date, payee: transaction.payee_name, amount: transaction.amount / 1000,
        tag: transaction.category_id?.slice(2), account: transaction.account_id, to: transaction.payee_id?.slice(3),
      }));
      return answer({ transaction });
    },
  } });
}

describePortContract('IFinanceProvider', financeProviderContract, {
  Buxfer: buxfer,
  YNAB: ynab,
  'in memory': (world) => new InMemoryFinanceProvider(world),
});

it('a provider that keeps the refusal to itself until the edit breaks the contract', async () => {
  class Unaware extends InMemoryFinanceProvider {
    canUpdateTransaction() { return true; }
    async updateTransaction(id, patch) {
      if (id.startsWith('s')) throw Object.assign(new Error('One line of a split'), { code: 'UNSUPPORTED_OPERATION' });
      return super.updateTransaction(id, patch);
    }
  }
  expect(await brokenRules(financeProviderContract, (world) => new Unaware(world)))
    .toEqual(['canUpdateTransaction tells beforehand which edits are refused']);
});
