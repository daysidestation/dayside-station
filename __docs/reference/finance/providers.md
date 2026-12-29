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

## Buxfer

`household/auth/buxfer.yml`: `email`, `password`. Buxfer's tags are the budget tags directly.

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
- **Splits.** Each line of a split is its own record, with id `<transaction>:<line>`, the parent's payee and date, and its own category. Split lines are read-only: YNAB edits a split as a whole, so `updateTransaction` refuses a line with an `UNSUPPORTED_OPERATION` error. Categorization treats that refusal as "read-only": the line stays as YNAB sent it, is reported as skipped (never as processed or failed), and is set aside from later runs. See "Confirmed writes" in [categorization](./categorization.md).
- **Transfers.** YNAB stores a transfer once in each account. Finance gets one record, from the outflow leg, with `fromAccount` and `toAccount`. Filtering by either account finds it.
- **Writes.** Categorization's `updateTransaction` sets the payee (`description`), memo, and the category for the first tag; a tag with no YNAB category fails before anything is written. Payroll sync's `addTransaction` creates expenses, income and transfers (a transfer pays the target account's transfer payee).
- **Rate limit.** YNAB allows 200 requests per hour per token. A read is one request per date range; the category list is cached for ten minutes. A `429` surfaces as `RATE_LIMITED`, a `401` as `AUTHENTICATION_ERROR`.
- **Pending.** YNAB's transaction list excludes pending transactions; uncleared ones arrive with `status: pending`.

### YNAB's API terms

- The API terms apply to every use, including a personal token. They forbid using the API "to copy or duplicate products or services offered by YNAB".
- YNAB says it "may decline applications that send YNAB user data to third-party AI models". That rule is about approving OAuth apps for other people's accounts, which is why there is no shared YNAB sign-in. On a self-hosted install, AI categorization sends transaction descriptions to the household's own AI provider only if the household has turned categorization on.
- Anywhere that advertises a YNAB integration must carry YNAB's required not-affiliated notice and must not suggest YNAB endorses it. Calling it "for YNAB" is allowed.

### Not done yet

- Delta requests (`last_knowledge_of_server`), which would cut requests further.
- The lifelog harvester stores finance records under the `buxfer` key whichever provider fetched them.
- Verification against a real YNAB plan. The adapter is built and tested against fixtures that use the field names of YNAB's published OpenAPI spec.
