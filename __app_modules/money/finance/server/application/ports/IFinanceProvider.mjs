/**
 * A household's finance provider: where accounts and transactions come from and
 * where edits go. One adapter offers every operation, in four roles. A service
 * is handed the whole provider and uses the role it needs.
 *
 * `RawTransaction` is the record shape in `__docs/reference/finance/providers.md`:
 * `amount` is always positive and `expenseAmount` carries the sign.
 */
export const FINANCE_PROVIDER_ROLES = Object.freeze({
  /** Is it set up, and how has it been doing. */
  status: Object.freeze(['isConfigured', 'getMetrics']),
  /** Records as the harvest, budget and payroll services read them. */
  rawReads: Object.freeze(['getTransactions', 'getAccounts']),
  /** Answers in domain entities, for the API. */
  queries: Object.freeze(['getAccountBalances', 'findByCategory', 'findByAccount', 'findInRange']),
  /** Edits. */
  writes: Object.freeze(['canUpdateTransaction', 'updateTransaction', 'addTransaction']),
});

const missing = (name) => { throw new Error(`IFinanceProvider.${name} must be implemented`); };

export class IFinanceProvider {
  // ---- status ----
  isConfigured() { missing('isConfigured'); }
  getMetrics() { missing('getMetrics'); }

  // ---- raw reads ----
  /**
   * @param {{ startDate?: string, endDate?: string, accounts?: string[], tagName?: string }} [_filter]
   * @returns {Promise<RawTransaction[]>} newest first
   */
  async getTransactions(_filter) { missing('getTransactions'); }
  /** @returns {Promise<Array<{ id, name: string, balance: number }>>} */
  async getAccounts() { missing('getAccounts'); }

  // ---- domain queries ----
  /** @returns {Promise<import('../../domain/entities/Account.mjs').Account[]>} */
  async getAccountBalances(_accountNames) { missing('getAccountBalances'); }
  /** @returns {Promise<import('../../domain/entities/Transaction.mjs').Transaction[]>} */
  async findByCategory(_category, _start, _end) { missing('findByCategory'); }
  async findByAccount(_account) { missing('findByAccount'); }
  async findInRange(_start, _end) { missing('findInRange'); }

  // ---- writes ----
  /**
   * May this row be edited on its own? Answered from the ID alone, without
   * asking the service. `false` is certain: `updateTransaction` would refuse
   * with code `UNSUPPORTED_OPERATION`. `true` promises only that it is worth trying.
   * @returns {boolean}
   */
  canUpdateTransaction(_id) { missing('canUpdateTransaction'); }
  /** Resolves only when the provider took the edit; a refusal rejects. */
  async updateTransaction(_id, _patch) { missing('updateTransaction'); }
  /**
   * Resolves only when the provider took it. A transfer names both accounts, or
   * is refused with code `INVALID_TRANSFER` before anything is sent.
   */
  async addTransaction(_transaction) { missing('addTransaction'); }
}
