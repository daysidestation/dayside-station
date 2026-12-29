import { Account } from '../../../domain/entities/Account.mjs';
import { Transaction } from '../../../domain/entities/Transaction.mjs';
import { IFinanceProvider } from '../IFinanceProvider.mjs';

const refusal = (message, code) => Object.assign(new Error(message), { code });

/** A provider with no service behind it. Proves that the port says enough. */
export class InMemoryFinanceProvider extends IFinanceProvider {
  #accounts; #rows; #refuse;

  constructor({ accounts, rows, refuse = false }) {
    super();
    this.#accounts = accounts;
    this.#refuse = refuse;
    this.#rows = rows.flatMap((row) => (row.lines
      ? row.lines.map((line) => this.#record({ ...row, ...line, locked: true }))
      : [this.#record(row)]));
  }

  #record({ id, date, payee, amount, tag, account, to, locked = false }) {
    const named = (key) => ({ id: key, name: this.#accounts.find((a) => a.id === key)?.name });
    const type = to ? 'transfer' : amount < 0 ? 'expense' : 'income';
    return {
      locked,
      row: {
        id, date, description: payee ?? '', memo: '', amount: Math.abs(amount), expenseAmount: to ? 0 : -amount,
        type, transactionType: type, tagNames: tag ? [tag] : [], tags: tag ?? '', accountId: account,
        accountName: named(account).name, status: 'cleared', ...(to && { fromAccount: named(account), toAccount: named(to) }),
      },
    };
  }

  isConfigured() { return true; }
  getMetrics() { return {}; }

  async getAccounts() { return structuredClone(this.#accounts); }

  async getTransactions({ startDate = '', endDate = '9999', accounts, tagName } = {}) {
    return this.#rows.map(({ row }) => structuredClone(row))
      .filter((row) => row.date >= startDate && row.date <= endDate)
      .filter((row) => !accounts?.length || accounts.includes(row.accountName) || accounts.includes(row.toAccount?.name))
      .filter((row) => !tagName || row.tagNames.includes(tagName))
      .sort((a, b) => b.date.localeCompare(a.date));
  }

  async getAccountBalances(names = []) {
    return this.#accounts.filter((a) => !names.length || names.includes(a.name)).map((a) => new Account({ ...a, type: 'checking' }));
  }

  async #entities(filter) {
    return (await this.getTransactions(filter)).map((row) => new Transaction({ ...row, category: row.tagNames[0], tags: row.tagNames }));
  }
  findByCategory(tagName, startDate, endDate) { return this.#entities({ tagName, startDate, endDate }); }
  findByAccount(account) { return this.#entities({ accounts: [account] }); }
  findInRange(startDate, endDate) { return this.#entities({ startDate, endDate }); }

  canUpdateTransaction(id) { return !this.#rows.some(({ row, locked }) => locked && row.id === id); }

  async updateTransaction(id, { description, tags, memo } = {}) {
    if (!this.canUpdateTransaction(id)) throw refusal('One line of a split', 'UNSUPPORTED_OPERATION');
    if (this.#refuse) throw refusal('Turned down', 'REFUSED');
    const { row } = this.#rows.find((entry) => entry.row.id === id);
    const tagNames = tags ? [tags].flat() : row.tagNames;
    Object.assign(row, { description: description || row.description, memo: memo || row.memo, tagNames, tags: tagNames.join(',') });
    return structuredClone(row);
  }

  async addTransaction({ accountId, fromAccountId = accountId, toAccountId, amount, date, description, tags = [], type = 'expense' }) {
    if (type === 'transfer' && (!fromAccountId || !toAccountId)) throw refusal('Both accounts are needed', 'INVALID_TRANSFER');
    if (this.#refuse) throw refusal('Turned down', 'REFUSED');
    const size = Math.abs(amount);
    this.#rows.push(this.#record({
      id: `new-${this.#rows.length + 1}`, date, payee: description, tag: [tags].flat()[0], account: fromAccountId,
      amount: type === 'income' ? size : -size, to: type === 'transfer' ? toAccountId : undefined,
    }));
  }
}
