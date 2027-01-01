/**
 * YamlFinanceDatastore - YAML-based finance data persistence
 *
 * Handles all finance-related YAML files:
 * - budget.config - Budget configuration
 * - finances - Compiled budget output
 * - {date}/transactions - Fetched transactions per budget period
 * - account.balances - Current account balances
 * - mortgage.transactions - Mortgage payment transactions
 * - transaction.memos - User annotations on transactions
 * - gpt - AI categorization configuration
 *
 * Base path (via ConfigService.getHouseholdPath): household[-{id}]/finance/
 */
import path from 'path';
import { IFinanceStore } from "../../application/ports/IFinanceStore.mjs";
import { InfrastructureError } from '#system/utils/errors/index.mjs';
import { ValidationError } from '#domains/core/errors/index.mjs';
import {
  ensureDir,
  getLinkStatsIfPresent,
  dirExists,
  fileExists,
  listDirsMatching,
  loadYaml,
  loadYamlSafe,
  saveYaml,
  yamlExists
} from '#system/utils/FileIO.mjs';

/** A YAML date parses to a Date and !!binary to a Uint8Array: objects, but not maps. */
const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));

/** A memo is text, an empty value, or an object carrying memo and/or effectiveDate. */
const isMemoEntry = (entry) => entry === null || typeof entry === 'string' || typeof entry === 'number' || isPlainObject(entry);
const isMemoMap = (value) => isPlainObject(value) && Object.values(value).every(isMemoEntry);
const isPairList = (value) => Array.isArray(value)
  && value.every(pair => isPlainObject(pair) && pair.debit !== undefined && pair.credit !== undefined);

export class YamlFinanceDatastore extends IFinanceStore {
  #configService;

  /**
   * @param {Object} config
   * @param {Object} config.configService - ConfigService instance for path resolution
   */
  constructor(config) {
    super();
    if (!config?.configService) {
      throw new InfrastructureError('YamlFinanceDatastore requires configService', {
        code: 'MISSING_DEPENDENCY',
        dependency: 'configService'
      });
    }
    this.#configService = config.configService;
  }

  /**
   * Get base path for finance files
   * @param {string} [householdId]
   * @returns {string}
   */
  getBasePath(householdId) {
    return this.#configService.getHouseholdPath('finance', householdId);
  }

  // ==========================================================================
  // Private Helpers
  // ==========================================================================

  /**
   * The folder of one budget period, which is named by its start date
   * @private
   */
  #periodPath(budgetPeriodId, householdId) {
    if (typeof budgetPeriodId !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(budgetPeriodId)) {
      throw new ValidationError('A budget period is named by its start date (YYYY-MM-DD)', { field: 'budgetDate' });
    }
    return path.join(this.getBasePath(householdId), budgetPeriodId);
  }

  /**
   * Read a data file
   * @private
   */
  #readData(basePath) {
    try {
      return loadYamlSafe(basePath);
    } catch (err) {
      console.error(`Error reading ${basePath}:`, err.message);
      return null;
    }
  }

  /**
   * Write a data file
   * @private
   */
  #writeData(basePath, data) {
    ensureDir(path.dirname(basePath));
    saveYaml(basePath, data, { noRefs: true });
  }

  /**
   * Read a user-annotation file before amending it. Only a file that is
   * verifiably absent reads as "nothing yet". A file that exists but cannot be
   * read, cannot be parsed or holds the wrong shape throws, so the caller never
   * rewrites what it failed to load.
   * @private
   * @returns {{ found: boolean, value: any }}
   */
  #readAnnotations(basePath, { describe, isValid }) {
    const name = path.basename(basePath);
    let resolved;
    let value;
    try {
      resolved = [basePath + '.yml', basePath + '.yaml'].find(file => getLinkStatsIfPresent(file));
      if (!resolved) return { found: false, value: undefined };
      value = loadYaml(resolved);
    } catch (err) {
      throw new InfrastructureError(`${name} could not be read; nothing was changed`, {
        code: 'FINANCE_STORE_UNREADABLE',
        file: name,
        cause: err?.code || err?.name || 'unknown'
      });
    }
    if (!isValid(value)) {
      throw new InfrastructureError(`${name} is not ${describe}; nothing was changed`, {
        code: 'FINANCE_STORE_INVALID',
        file: name
      });
    }
    return { found: true, value, resolved };
  }

  // ==========================================================================
  // Budget Configuration
  // ==========================================================================

  /**
   * Get budget configuration
   * @param {string} [householdId]
   * @returns {Object|null}
   */
  getBudgetConfig(householdId) {
    const filePath = path.join(this.getBasePath(householdId), 'budget.config');
    return this.#readData(filePath);
  }

  /**
   * Save budget configuration
   * @param {Object} config
   * @param {string} [householdId]
   */
  saveBudgetConfig(config, householdId) {
    const filePath = path.join(this.getBasePath(householdId), 'budget.config');
    this.#writeData(filePath, config);
  }

  // ==========================================================================
  // Compiled Finances (Output)
  // ==========================================================================

  /**
   * Get compiled finances (budgets + mortgage)
   * @param {string} [householdId]
   * @returns {{budgets: Object, mortgage: Object}|null}
   */
  getCompiledFinances(householdId) {
    const filePath = path.join(this.getBasePath(householdId), 'finances');
    return this.#readData(filePath);
  }

  /**
   * Save compiled finances
   * @param {{budgets: Object, mortgage: Object}} data
   * @param {string} [householdId]
   */
  saveCompiledFinances(data, householdId) {
    const filePath = path.join(this.getBasePath(householdId), 'finances');
    this.#writeData(filePath, data);
  }

  // ==========================================================================
  // Transactions (per budget period)
  // ==========================================================================

  /**
   * Get transactions for a budget period
   * @param {string} budgetPeriodId - Budget period start date (YYYY-MM-DD)
   * @param {string} [householdId]
   * @returns {Object[]|null}
   */
  getTransactions(budgetPeriodId, householdId) {
    const filePath = path.join(this.#periodPath(budgetPeriodId, householdId), 'transactions');
    const data = this.#readData(filePath);
    return data?.transactions || null;
  }

  /**
   * Save transactions for a budget period
   * @param {string} budgetPeriodId - Budget period start date (YYYY-MM-DD)
   * @param {Object[]} transactions
   * @param {string} [householdId]
   */
  saveTransactions(budgetPeriodId, transactions, householdId) {
    const dirPath = this.#periodPath(budgetPeriodId, householdId);
    ensureDir(dirPath);

    const filePath = path.join(dirPath, 'transactions');
    this.#writeData(filePath, { transactions });
  }

  /**
   * Get all transactions across budget periods
   * @param {string[]} budgetPeriodIds - Array of period IDs to load
   * @param {string} [householdId]
   * @returns {Object[]}
   */
  getAllTransactions(budgetPeriodIds, householdId) {
    const allTransactions = [];
    for (const periodId of budgetPeriodIds) {
      const transactions = this.getTransactions(periodId, householdId);
      if (transactions) {
        allTransactions.push(...transactions);
      }
    }
    return allTransactions;
  }

  // ==========================================================================
  // Account Balances
  // ==========================================================================

  /**
   * Get account balances
   * @param {string} [householdId]
   * @returns {Object[]|null}
   */
  getAccountBalances(householdId) {
    const filePath = path.join(this.getBasePath(householdId), 'account.balances');
    const data = this.#readData(filePath);
    return data?.accountBalances || null;
  }

  /**
   * Save account balances
   * @param {Object[]} accountBalances
   * @param {string} [householdId]
   */
  saveAccountBalances(accountBalances, householdId) {
    const filePath = path.join(this.getBasePath(householdId), 'account.balances');
    this.#writeData(filePath, { accountBalances });
  }

  // ==========================================================================
  // Mortgage Transactions
  // ==========================================================================

  /**
   * Get mortgage transactions
   * @param {string} [householdId]
   * @returns {Object[]|null}
   */
  getMortgageTransactions(householdId) {
    const filePath = path.join(this.getBasePath(householdId), 'mortgage.transactions');
    const data = this.#readData(filePath);
    return data?.mortgageTransactions || null;
  }

  /**
   * Save mortgage transactions
   * @param {Object[]} mortgageTransactions
   * @param {string} [householdId]
   */
  saveMortgageTransactions(mortgageTransactions, householdId) {
    const filePath = path.join(this.getBasePath(householdId), 'mortgage.transactions');
    this.#writeData(filePath, { mortgageTransactions });
  }

  // ==========================================================================
  // Mortgage Statements (PDF-derived authoritative data)
  // ==========================================================================

  /**
   * Get mortgage statements (PDF-derived principal balances and P/I/E splits)
   * @param {string} [householdId]
   * @returns {{ loan: Object, statements: Object, escrowAnalyses: Object }|null}
   */
  getMortgageStatements(householdId) {
    const filePath = path.join(this.getBasePath(householdId), 'mortgage.statements');
    return this.#readData(filePath);
  }

  // ==========================================================================
  // Transaction Memos
  // ==========================================================================

  /**
   * Get all transaction memos
   * @param {string} [householdId]
   * @returns {Object<string, string>} Map of transactionId -> memo
   */
  getMemos(householdId) {
    const filePath = path.join(this.getBasePath(householdId), 'transaction.memos');
    return this.#readData(filePath) || {};
  }

  /**
   * Get memo for a specific transaction
   * @param {string} transactionId
   * @param {string} [householdId]
   * @returns {string|null}
   */
  getMemo(transactionId, householdId) {
    const memos = this.getMemos(householdId);
    return memos[transactionId] || null;
  }

  /**
   * Save memo for a transaction
   * @param {string} transactionId
   * @param {string} memo
   * @param {string} [householdId]
   */
  saveMemo(transactionId, memo, householdId) {
    const filePath = path.join(this.getBasePath(householdId), 'transaction.memos');
    const { found, value, resolved } = this.#readAnnotations(filePath, {
      describe: 'a map of transaction IDs to memos',
      isValid: isMemoMap
    });
    const memos = found ? value : {};
    // The editor replaces the two fields it owns, including clearing a date.
    const previous = memos[transactionId];
    const extra = isPlainObject(previous) ? { ...previous } : {};
    delete extra.memo;
    delete extra.effectiveDate;
    const updated = Object.keys(extra).length
      ? { ...extra, ...(isPlainObject(memo) ? memo : { memo }) }
      : memo;
    this.#writeData(resolved ?? filePath, { ...memos, [transactionId]: updated });
  }

  /**
   * Apply memos to transactions
   * @param {Object[]} transactions
   * @param {string} [householdId]
   * @returns {Object[]} Transactions with memos applied
   */
  applyMemos(transactions, householdId) {
    const memos = this.getMemos(householdId);
    return transactions.map(txn => {
      const entry = memos[String(txn.id)];
      if (!entry) return txn;
      // Support plain string (legacy) or object with memo + effectiveDate
      if (typeof entry === 'string') {
        return { ...txn, memo: entry };
      }
      const result = { ...txn };
      if (entry.memo) result.memo = entry.memo;
      if (entry.effectiveDate) {
        result.originalDate = txn.date;
        result.date = entry.effectiveDate;
      }
      return result;
    });
  }

  // ==========================================================================
  // Transaction Pairs
  // ==========================================================================

  /**
   * Get all transaction pairs
   * @param {string} [householdId]
   * @returns {Array<{debit: number, credit: number, desc: string}>}
   */
  getPairs(householdId) {
    const filePath = path.join(this.getBasePath(householdId), 'transaction.pairs');
    return this.#readData(filePath) || [];
  }

  /**
   * Save all transaction pairs
   * @param {Array<{debit: number, credit: number, desc: string}>} pairs
   * @param {string} [householdId]
   */
  savePairs(pairs, householdId) {
    const { filePath } = this.#readPairsForWrite(householdId);
    this.#writeData(filePath, pairs);
  }

  /**
   * Add a transaction pair
   * @param {{debit: number, credit: number, desc: string}} pair
   * @param {string} [householdId]
   */
  addPair(pair, householdId) {
    const { filePath, pairs } = this.#readPairsForWrite(householdId);
    const exists = pairs.some(p => p.debit === pair.debit && p.credit === pair.credit);
    if (exists) return;
    this.#writeData(filePath, [...pairs, pair]);
  }

  /**
   * Remove a transaction pair. Removing a pair that is not stored writes nothing.
   * @param {number} debit - Debit transaction ID
   * @param {number} credit - Credit transaction ID
   * @param {string} [householdId]
   */
  removePair(debit, credit, householdId) {
    const { filePath, pairs } = this.#readPairsForWrite(householdId);
    const filtered = pairs.filter(p => !(p.debit === debit && p.credit === credit));
    if (filtered.length === pairs.length) return;
    this.#writeData(filePath, filtered);
  }

  /** @private */
  #readPairsForWrite(householdId) {
    const filePath = path.join(this.getBasePath(householdId), 'transaction.pairs');
    const { found, value, resolved } = this.#readAnnotations(filePath, {
      describe: 'a list of debit and credit pairs',
      isValid: isPairList
    });
    return { filePath: resolved ?? filePath, pairs: found ? value : [] };
  }

  // ==========================================================================
  // AI Categorization Config
  // ==========================================================================

  /**
   * Get AI categorization configuration
   * @param {string} [householdId]
   * @returns {{validTags: string[], chat: Object[]}|null}
   */
  getCategorizationConfig(householdId) {
    const filePath = path.join(this.getBasePath(householdId), 'gpt');
    return this.#readData(filePath);
  }

  /**
   * Get the categorizer's settled map (transaction id -> friendly name)
   * @param {string} [householdId]
   * @returns {Object<string,string>|null}
   */
  getCategorizationSettled(householdId) {
    const filePath = path.join(this.getBasePath(householdId), 'categorization.settled');
    return this.#readData(filePath);
  }

  /**
   * Save the categorizer's settled map
   * @param {Object<string,string>} map
   * @param {string} [householdId]
   */
  saveCategorizationSettled(map, householdId) {
    const filePath = path.join(this.getBasePath(householdId), 'categorization.settled');
    const { resolved } = this.#readAnnotations(filePath, {
      describe: 'a map of transaction IDs to categories', isValid: isPlainObject
    });
    this.#writeData(resolved ?? filePath, map);
  }

  // ==========================================================================
  // Payroll Data
  // ==========================================================================

  /**
   * Get payroll data (paychecks)
   * @param {string} [householdId]
   * @returns {{paychecks: Object}|null}
   */
  getPayrollData(householdId) {
    const filePath = path.join(this.getBasePath(householdId), 'payroll');
    return this.#readData(filePath);
  }

  /**
   * Save payroll data
   * @param {string} householdId
   * @param {{paychecks: Object}} data
   */
  savePayrollData(householdId, data) {
    const filePath = path.join(this.getBasePath(householdId), 'payroll');
    this.#writeData(filePath, data);
  }

  /**
   * Get payroll mapping dictionary (for transaction categorization)
   * @param {string} [householdId]
   * @returns {Array<{input: string, desc: string, cat: string, exclude?: boolean}>}
   */
  getPayrollMapping(householdId) {
    const filePath = path.join(this.getBasePath(householdId), 'payrollDict');
    const data = this.#readData(filePath);
    return data?.mapping || [];
  }

  // ==========================================================================
  // Utility Methods
  // ==========================================================================

  /**
   * Check if finance data exists for household
   * @param {string} [householdId]
   * @returns {boolean}
   */
  exists(householdId) {
    const basePath = path.join(this.getBasePath(householdId), 'budget.config');
    return yamlExists(basePath);
  }

  /**
   * List budget periods (directories with transactions)
   * @param {string} [householdId]
   * @returns {string[]} Array of YYYY-MM-DD strings
   */
  listBudgetPeriods(householdId) {
    const basePath = this.getBasePath(householdId);
    if (!dirExists(basePath)) return [];

    return listDirsMatching(basePath, /^\d{4}-\d{2}-\d{2}$/)
      .filter(name => {
        const txnBasePath = path.join(basePath, name, 'transactions');
        return yamlExists(txnBasePath);
      })
      .sort();
  }
}

export default YamlFinanceDatastore;
