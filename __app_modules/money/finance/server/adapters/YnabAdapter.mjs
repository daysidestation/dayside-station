/**
 * YnabAdapter - finance provider backed by the YNAB API (https://api.ynab.com).
 *
 * The finance services read raw transaction records in the shape Buxfer's API
 * returns (positive `amount`, signed `expenseAmount`, `type`, `tagNames`,
 * `accountName`, `fromAccount`/`toAccount` on transfers). This adapter
 * translates YNAB's records into that shape, so a household can keep its
 * budget in YNAB and use Finance on top of it.
 *
 * Translation rules:
 * - Amounts: YNAB sends milliunits (1000 = one unit), negative for outflows.
 * - A YNAB category is the record's tag. `categoryMap` renames categories to
 *   the household's budget tags (e.g. "Inflow: Ready to Assign" -> "Income").
 * - A split transaction becomes one record per split line, id `<parent>:<sub>`.
 *   Split lines are read-only here: YNAB edits a split as a whole.
 * - A transfer has two legs in YNAB, one per account. It becomes ONE record,
 *   from the outflow leg, with fromAccount and toAccount, as Buxfer reports it.
 *
 * Auth: a Personal Access Token, which YNAB intends for an account owner using
 * the API on their own account, which is what a self-hosted install is.
 * Rate limit: 200 requests per hour per token, so reads are one call per
 * range and the category list is cached.
 */

import { Transaction } from "../domain/entities/Transaction.mjs";
import { Account } from "../domain/entities/Account.mjs";
import { IFinanceProvider } from "../application/ports/IFinanceProvider.mjs";
import { nowTs24, nowDate } from '#system/utils/index.mjs';
import { InfrastructureError } from '#system/utils/errors/index.mjs';

/** YNAB's plans collection; every call is under one plan. */
const YNAB_PLANS_URL = 'https://api.ynab.com/v1/plans';
const CATEGORY_CACHE_MS = 10 * 60 * 1000;
const SPLIT_SEPARATOR = ':';

const ACCOUNT_TYPES = {
  checking: 'checking',
  savings: 'savings',
  cash: 'checking',
  creditCard: 'credit',
  lineOfCredit: 'credit',
  otherAsset: 'investment',
  otherLiability: 'loan',
  mortgage: 'loan',
  autoLoan: 'loan',
  studentLoan: 'loan',
  personalLoan: 'loan',
  medicalDebt: 'loan',
  otherDebt: 'loan',
};

const toUnits = (milliunits) => Math.round(Number(milliunits || 0)) / 1000;
const toMilliunits = (units) => Math.round(Number(units) * 1000);

export class YnabAdapter extends IFinanceProvider {
  /**
   * @param {Object} config
   * @param {string} config.token - YNAB Personal Access Token
   * @param {string} [config.planId='last-used'] - YNAB plan (budget) id
   * @param {Object<string,string>} [config.categoryMap] - YNAB category name -> household tag
   * @param {string} [config.currency='USD']
   * @param {Object} deps
   * @param {Object} deps.httpClient - HttpClient (get/post/put/delete, throws on non-2xx)
   * @param {Object} [deps.logger]
   */
  constructor(config = {}, deps = {}) {
    super();
    const token = config.token || config.access_token || config.accessToken;
    const { httpClient, logger } = deps;

    if (!token) {
      throw new InfrastructureError('YNAB personal access token required (token)', {
        code: 'MISSING_CONFIG',
        service: 'YNAB'
      });
    }
    if (!httpClient) {
      throw new InfrastructureError('YnabAdapter requires httpClient', {
        code: 'MISSING_DEPENDENCY',
        service: 'YNAB'
      });
    }

    this.token = token;
    this.planId = config.planId || config.plan_id || config.budgetId || config.budget_id || 'last-used';
    this.categoryMap = config.categoryMap || config.category_map || {};
    this.currency = config.currency || 'USD';
    this.httpClient = httpClient;
    this.logger = logger || console;

    this.categoryCache = null;
    this.categoryCacheAt = 0;

    this.metrics = {
      startedAt: Date.now(),
      requests: 0,
      errors: 0,
      rateLimited: 0,
      lastRequestAt: null
    };
  }

  // ============ HTTP ============

  /**
   * Call the YNAB API and return the response's `data` object.
   * @param {'GET'|'POST'|'PUT'|'DELETE'} method
   * @param {string} path - Path under /plans/{planId}, e.g. '/transactions'
   * @param {Object} [options]
   * @param {Object} [options.query]
   * @param {Object} [options.body]
   */
  async request(method, path, { query, body } = {}) {
    const qs = query
      ? new URLSearchParams(Object.entries(query).filter(([, v]) => v !== undefined && v !== null)).toString()
      : '';
    const url = `${YNAB_PLANS_URL}/${encodeURIComponent(this.planId)}${path}${qs ? `?${qs}` : ''}`;
    const options = { headers: { Authorization: `Bearer ${this.token}`, Accept: 'application/json' } };

    this.metrics.requests++;
    this.metrics.lastRequestAt = Date.now();

    try {
      let response;
      if (method === 'GET') response = await this.httpClient.get(url, options);
      else if (method === 'POST') response = await this.httpClient.post(url, body, options);
      else if (method === 'PUT') response = await this.httpClient.put(url, body, options);
      else if (method === 'DELETE') response = await this.httpClient.delete(url, options);
      else throw new Error(`Unsupported method ${method}`);
      return response?.data?.data ?? null;
    } catch (error) {
      this.metrics.errors++;
      const status = error.status ?? error.statusCode ?? error.response?.status;
      if (status === 429) {
        this.metrics.rateLimited++;
        this.logger.warn?.('ynab.rate_limited', { method, path });
        throw new InfrastructureError('YNAB rate limit reached (200 requests per hour per token)', {
          code: 'RATE_LIMITED',
          service: 'YNAB'
        });
      }
      if (status === 401) {
        this.logger.error?.('ynab.unauthorized', { method, path });
        throw new InfrastructureError('YNAB rejected the access token', {
          code: 'AUTHENTICATION_ERROR',
          service: 'YNAB'
        });
      }
      this.logger.error?.('ynab.request_failed', { method, path, status, error: error.message });
      throw error;
    }
  }

  // ============ Raw records (the shape the finance services read) ============

  /**
   * Accounts, in the shape the finance services read.
   * @returns {Promise<Object[]>} [{ id, name, type, balance, currency, closed, onBudget }]
   */
  async getAccounts() {
    const data = await this.request('GET', '/accounts');
    return (data?.accounts || [])
      .filter(a => !a.deleted)
      .map(a => ({
        id: a.id,
        name: a.name,
        type: a.type,
        balance: toUnits(a.balance),
        currency: a.balance_currency || this.currency,
        closed: !!a.closed,
        onBudget: !!a.on_budget,
        transferPayeeId: a.transfer_payee_id || null,
      }));
  }

  /**
   * Transactions in a date range, as raw records.
   * @param {Object} [options]
   * @param {string} [options.startDate] - YYYY-MM-DD, default one year ago
   * @param {string} [options.endDate] - YYYY-MM-DD, default today
   * @param {string[]} [options.accounts] - Account names or ids; a transfer touching one counts
   * @param {string} [options.tagName] - Keep only records with this tag
   * @returns {Promise<Object[]>} Newest first
   */
  async getTransactions({ startDate, endDate, accounts, tagName } = {}) {
    startDate = startDate || this.getDefaultStartDate();
    endDate = endDate || this.getDefaultEndDate();

    const data = await this.request('GET', '/transactions', {
      query: { since_date: startDate, until_date: endDate }
    });

    let records = this.toRecords(data?.transactions || [])
      // YNAB applies until_date; filter again so a server that ignores it can't widen the range.
      .filter(r => r.date >= startDate && r.date <= endDate);

    if (accounts?.length) {
      const wanted = new Set(accounts.map(String));
      records = records.filter(r =>
        wanted.has(String(r.accountName)) || wanted.has(String(r.accountId)) ||
        (r.toAccount && (wanted.has(String(r.toAccount.name)) || wanted.has(String(r.toAccount.id))))
      );
    }
    if (tagName) {
      records = records.filter(r => r.tagNames.includes(tagName));
    }

    records.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));

    this.logger.debug?.('ynab.transactions_fetched', {
      count: records.length,
      startDate,
      endDate,
      accounts: accounts?.length || 0
    });
    return records;
  }

  /**
   * Turn YNAB TransactionDetail objects into raw records.
   * @param {Object[]} transactions
   * @returns {Object[]}
   */
  toRecords(transactions) {
    const accountNames = new Map();
    for (const t of transactions) {
      if (t.account_id && t.account_name) accountNames.set(t.account_id, t.account_name);
    }

    const records = [];
    for (const t of transactions) {
      if (t.deleted) continue;
      const subs = (t.subtransactions || []).filter(s => !s.deleted);

      if (subs.length) {
        subs.forEach(s => {
          const record = this.toRecord({
            id: `${t.id}${SPLIT_SEPARATOR}${s.id}`,
            parentId: t.id,
            date: t.date,
            milliunits: s.amount,
            payee: s.payee_name || t.payee_name,
            memo: s.memo || t.memo,
            category: s.category_name,
            accountId: t.account_id,
            accountName: t.account_name,
            transferAccountId: s.transfer_account_id,
            cleared: t.cleared,
            approved: t.approved,
            flag: t.flag_color,
          }, accountNames);
          if (record) records.push(record);
        });
        continue;
      }

      const record = this.toRecord({
        id: t.id,
        parentId: null,
        date: t.date,
        milliunits: t.amount,
        payee: t.payee_name,
        memo: t.memo,
        category: t.category_name,
        accountId: t.account_id,
        accountName: t.account_name,
        transferAccountId: t.transfer_account_id,
        cleared: t.cleared,
        approved: t.approved,
        flag: t.flag_color,
      }, accountNames);
      if (record) records.push(record);
    }
    return records;
  }

  /**
   * One raw record. Returns null for the inflow leg of a transfer: the
   * outflow leg carries both accounts.
   */
  toRecord(line, accountNames) {
    const amount = toUnits(line.milliunits);
    const isTransfer = !!line.transferAccountId;

    if (isTransfer && amount > 0) return null;

    const tag = this.toTag(line.category);
    const tagNames = tag ? [tag] : [];
    const type = isTransfer ? 'transfer' : amount < 0 ? 'expense' : 'income';
    const transferName = isTransfer ? (accountNames.get(line.transferAccountId) || null) : null;

    return {
      id: line.id,
      date: line.date,
      description: line.payee || '',
      memo: line.memo || '',
      amount: Math.abs(amount),
      // Buxfer convention: spending positive, money in negative, transfers 0.
      expenseAmount: isTransfer ? 0 : -amount,
      type,
      transactionType: type,
      tagNames,
      tags: tagNames.join(','),
      accountId: line.accountId,
      accountName: line.accountName,
      ...(isTransfer ? {
        fromAccount: { id: line.accountId, name: line.accountName },
        toAccount: { id: line.transferAccountId, name: transferName },
      } : {}),
      status: line.cleared === 'uncleared' ? 'pending' : 'cleared',
      ynab: {
        id: line.id,
        parentId: line.parentId,
        category: line.category || null,
        cleared: line.cleared,
        approved: line.approved,
        flag: line.flag || null,
      },
    };
  }

  /** YNAB category name -> household tag. Uncategorized and split markers give no tag. */
  toTag(categoryName) {
    if (!categoryName) return null;
    if (Object.hasOwn(this.categoryMap, categoryName)) return this.categoryMap[categoryName] || null;
    if (categoryName === 'Uncategorized' || categoryName === 'Split (Multiple Categories)...') return null;
    return categoryName;
  }

  /** Household tag -> YNAB category id, through categoryMap, then by category name. */
  async toCategoryId(tag) {
    const reverse = Object.entries(this.categoryMap).find(([, mapped]) => mapped === tag);
    const name = reverse ? reverse[0] : tag;
    const categories = await this.getCategories();
    const match = categories.find(c => c.name === name);
    if (!match) {
      throw new InfrastructureError(`No YNAB category for tag "${tag}"`, {
        code: 'UNKNOWN_CATEGORY',
        service: 'YNAB',
        tag
      });
    }
    return match.id;
  }

  /** Category list, cached to stay inside the rate limit. */
  async getCategories() {
    if (this.categoryCache && Date.now() - this.categoryCacheAt < CATEGORY_CACHE_MS) {
      return this.categoryCache;
    }
    const data = await this.request('GET', '/categories');
    this.categoryCache = (data?.category_groups || [])
      .flatMap(g => g.categories || [])
      .filter(c => !c.deleted)
      .map(c => ({ id: c.id, name: c.name, group: c.category_group_name || null, hidden: !!c.hidden }));
    this.categoryCacheAt = Date.now();
    return this.categoryCache;
  }

  // ============ Writes ============

  /** A split line's ID holds the parent's, and YNAB edits a split only as a whole. */
  canUpdateTransaction(id) {
    return !String(id).includes(SPLIT_SEPARATOR);
  }

  /**
   * Update a transaction's payee (description), category (first tag) or memo.
   * @param {string} id
   * @param {Object} patch
   */
  async updateTransaction(id, { description, tags, memo } = {}) {
    if (!this.canUpdateTransaction(id)) {
      throw new InfrastructureError('A line of a YNAB split cannot be edited on its own; edit the split in YNAB', {
        code: 'UNSUPPORTED_OPERATION',
        service: 'YNAB',
        id
      });
    }

    const transaction = {};
    if (description) transaction.payee_name = description;
    if (memo) transaction.memo = memo;
    const tag = Array.isArray(tags) ? tags[0] : (typeof tags === 'string' ? tags.split(',')[0]?.trim() : null);
    if (tag) transaction.category_id = await this.toCategoryId(tag);

    if (!Object.keys(transaction).length) return null;

    const data = await this.request('PUT', `/transactions/${encodeURIComponent(id)}`, { body: { transaction } });
    this.logger.info?.('ynab.transaction_updated', { id, fields: Object.keys(transaction) });
    return data?.transaction ?? data;
  }

  /**
   * Add a transaction. A transfer needs fromAccountId (or accountId) and toAccountId.
   * @param {Object} txn
   */
  async addTransaction({
    accountId,
    amount,
    date,
    description,
    tags = [],
    type = 'expense',
    status = 'cleared',
    toAccountId,
    fromAccountId
  }) {
    const magnitude = Math.abs(toMilliunits(amount));
    const transaction = {
      date,
      cleared: status === 'cleared' ? 'cleared' : 'uncleared',
      approved: true,
    };

    if (type === 'transfer') {
      const from = fromAccountId || accountId;
      if (!from || !toAccountId) {
        throw new InfrastructureError('YNAB transfer requires fromAccountId (or accountId) AND toAccountId', {
          code: 'INVALID_TRANSFER',
          service: 'YNAB',
          fromAccountId,
          accountId,
          toAccountId
        });
      }
      const accounts = await this.getAccounts();
      const target = accounts.find(a => a.id === toAccountId);
      if (!target?.transferPayeeId) {
        throw new InfrastructureError(`YNAB account ${toAccountId} not found for transfer`, {
          code: 'INVALID_TRANSFER',
          service: 'YNAB',
          toAccountId
        });
      }
      transaction.account_id = from;
      transaction.amount = -magnitude;
      transaction.payee_id = target.transferPayeeId;
      if (description) transaction.memo = description;
    } else {
      if (!accountId) {
        throw new InfrastructureError('YNAB transaction requires accountId', {
          code: 'MISSING_ACCOUNT',
          service: 'YNAB'
        });
      }
      transaction.account_id = accountId;
      transaction.amount = type === 'income' ? magnitude : -magnitude;
      if (description) transaction.payee_name = description;
      const tag = Array.isArray(tags) ? tags[0] : (typeof tags === 'string' ? tags.split(',')[0]?.trim() : null);
      if (tag) transaction.category_id = await this.toCategoryId(tag);
    }

    const data = await this.request('POST', '/transactions', { body: { transaction } });
    this.logger.info?.('ynab.transaction_added', { type, date });
    return data?.transaction ?? data;
  }

  /**
   * Delete a transaction.
   * @param {string} id
   */
  async deleteTransaction(id) {
    if (String(id).includes(SPLIT_SEPARATOR)) {
      throw new InfrastructureError('A line of a YNAB split cannot be deleted on its own', {
        code: 'UNSUPPORTED_OPERATION',
        service: 'YNAB',
        id
      });
    }
    const data = await this.request('DELETE', `/transactions/${encodeURIComponent(id)}`);
    this.logger.info?.('ynab.transaction_deleted', { id });
    return data?.transaction ?? data;
  }

  // ============ IFinanceProvider ============

  async findInRange(startDate, endDate) {
    const records = await this.getTransactions({ startDate, endDate });
    return records.map(r => this.mapToTransaction(r));
  }

  async findByCategory(category, startDate, endDate) {
    const records = await this.getTransactions({ startDate, endDate, tagName: category });
    return records.map(r => this.mapToTransaction(r));
  }

  async findByAccount(account) {
    const records = await this.getTransactions({ accounts: [account] });
    return records.map(r => this.mapToTransaction(r));
  }

  async getAccountBalances(accountNames = []) {
    const accounts = await this.getAccounts();
    const filtered = accountNames.length
      ? accounts.filter(a => accountNames.includes(a.name))
      : accounts;
    return filtered.map(a => new Account({
      id: a.id,
      name: a.name,
      type: ACCOUNT_TYPES[a.type] || 'checking',
      balance: a.balance,
      currency: a.currency,
      institution: null,
      lastUpdated: nowTs24()
    }));
  }

  mapToTransaction(record) {
    return new Transaction({
      id: record.id,
      date: record.date,
      amount: record.amount,
      description: record.description,
      category: record.tagNames[0] || null,
      accountId: record.accountId,
      type: record.type,
      tags: record.tagNames,
      metadata: {
        memo: record.memo,
        ynabId: record.ynab.id,
        ynabParentId: record.ynab.parentId,
        ynabCategory: record.ynab.category
      }
    });
  }

  isConfigured() {
    return !!this.token;
  }

  getMetrics() {
    return {
      uptime: { ms: Date.now() - this.metrics.startedAt },
      totals: {
        requests: this.metrics.requests,
        errors: this.metrics.errors,
        rateLimited: this.metrics.rateLimited
      },
      planId: this.planId,
      lastRequestAt: this.metrics.lastRequestAt
        ? new Date(this.metrics.lastRequestAt).toISOString()
        : null
    };
  }

  getDefaultStartDate() {
    const date = new Date();
    date.setFullYear(date.getFullYear() - 1);
    return date.toISOString().split('T')[0];
  }

  getDefaultEndDate() {
    return nowDate();
  }
}

export default YnabAdapter;
