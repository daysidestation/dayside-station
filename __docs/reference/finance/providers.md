# Finance data sources

Finance reads accounts and transactions from one provider per household: Buxfer or YNAB. The household picks it in `integrations.yml`, and the provider's credentials go in the household auth folder. Both adapters live in `__app_modules/money/finance/server/adapters/` and implement `IFinanceProvider`.

```yaml
# household integrations.yml: one finance provider
ynab: {}          # or: buxfer: {}
```

## The record shape

The finance services (harvest, budget compilation, categorization, day-to-day rebalance, payroll sync) read raw transaction records in the shape Buxfer's API returns. Every provider produces that shape:

| Field | Meaning |
|---|---|
| `id`, `date` | Provider id; `YYYY-MM-DD` |
| `description`, `memo` | Payee or description; free note |
| `amount` | Always positive |
| `expenseAmount` | Spending positive, money in negative, transfers `0` |
| `type`, `transactionType` | `expense`, `income` or `transfer` |
| `tagNames`, `tags` | Budget tags as an array, and joined with commas |
| `accountId`, `accountName` | The account the record belongs to |
| `fromAccount`, `toAccount` | `{ id, name }`, on transfers only |
| `status` | `cleared` or `pending` |

A new provider has to produce these fields; the services do not branch on the provider.

## The port

`IFinanceProvider` groups its operations by role:

| Role | Operations | Used by |
|---|---|---|
| Status | `isConfigured`, `getMetrics` | Finance API |
| Raw reads | `getTransactions`, `getAccounts` | harvest, payroll sync |
| Domain queries | `getAccountBalances`, `findByCategory`, `findByAccount`, `findInRange` | Finance API |
| Writes | `canUpdateTransaction`, `updateTransaction`, `addTransaction` | categorization, day-to-day rebalance, payroll sync, Finance API |

- `canUpdateTransaction(id)` answers from the ID alone whether a row can be edited on its own. Categorization and the day-to-day rebalance ask it first, so a read-only row costs no write.
- A write resolves only when the provider took it. A refusal rejects, also when the service sends it with HTTP 200.
- Both adapters and an in-memory one run the same rules, in `application/ports/tests/IFinanceProvider.contract.mjs`. Add a new provider there.

## Buxfer

`household/auth/buxfer.yml`: `email`, `password`. Buxfer's tags are the budget tags directly. It has no split lines, so every row can be edited.

## YNAB

`household/auth/ynab.yml`:

```yaml
token: <Personal Access Token>     # YNAB: Account Settings > Developer Settings
plan_id: <plan id>                 # optional; default "last-used"
category_map:                      # optional; YNAB category name -> Finance tag
  "Inflow: Ready to Assign": Income
```

A Personal Access Token is YNAB's method for an account owner reading their own account, which is what a self-hosted install does. Keep it in the auth folder; never commit it.

How YNAB records become Finance records:

- **Amounts.** YNAB sends milliunits (1000 = one unit), negative for money out. Money out becomes an `expense`; money in becomes `income` with a negative `expenseAmount`, so a refund in a category reduces that category's spending.
- **Tags.** A YNAB category is the record's tag, renamed through `category_map` when listed there. `Uncategorized` gives no tag. To have budget compilation count pay as income, map YNAB's inflow category to the tag your budget uses for income.
- **Splits.** Each line of a split is its own record, with id `<transaction>:<line>`, the parent's payee and date, and its own category. Split lines are read-only: YNAB edits a split as a whole, so `canUpdateTransaction` is false for a line and `updateTransaction` refuses it with an `UNSUPPORTED_OPERATION` error. For categorization the line stays as YNAB sent it, is reported as skipped (never as processed or failed), and is set aside before any write. See "Confirmed writes" in [categorization](./categorization.md).
- **Transfers.** YNAB stores a transfer once in each account. Finance gets one record, from the outflow leg, with `fromAccount` and `toAccount`. Filtering by either account finds it.
- **Writes.** Categorization's `updateTransaction` sets the payee (`description`), memo, and the category for the first tag; a tag with no YNAB category fails before anything is written. Payroll sync's `addTransaction` creates expenses, income and transfers (a transfer pays the target account's transfer payee).
- **Rate limit.** YNAB allows 200 requests per hour per token. A read is one request per date range; the category list is cached for ten minutes. A `429` surfaces as `RATE_LIMITED`, a `401` as `AUTHENTICATION_ERROR`.
- **Pending.** YNAB's transaction list excludes pending transactions; uncleared ones arrive with `status: pending`.

### YNAB's API terms

- The API terms apply to every use, including a personal token. They forbid using the API "to copy or duplicate products or services offered by YNAB".
- YNAB says it "may decline applications that send YNAB user data to third-party AI models". That rule is about approving OAuth apps for other people's accounts, which is why there is no shared YNAB sign-in. On a self-hosted install, AI categorization sends transaction descriptions to the household's own AI provider only if the household has turned categorization on.
- Anywhere that advertises a YNAB integration must carry YNAB's required not-affiliated notice and must not suggest YNAB endorses it. Calling it "for YNAB" is allowed.

## Names kept from before

These names say `buxfer` whichever provider the household uses. They are stored or public names, not a choice of provider:

- the lifelog harvester stores finance records under the `buxfer` key, and `BuxferHarvester` takes the provider as `buxferAdapter`;
- the Finance API reports `source: buxfer` and `adapter: buxfer`.

The provider itself reaches Finance's services as `financeProvider`.

### Not done yet

- Delta requests (`last_knowledge_of_server`), which would cut requests further.
- Verification against a real YNAB plan. The adapter is built and tested against fixtures that use the field names of YNAB's published OpenAPI spec.
