/**
 * Made-up family finances for this calendar year and the last, which the yearly
 * budget page needs. Spending repeats the four-week script; bills and pay follow
 * the calendar. A transaction is written once its hour has passed. The app's own
 * budget code compiles them, so every figure on the Finance screen is a real
 * calculation.
 */
import path from 'node:path';
import { YamlFinanceDatastore } from '../../../__app_modules/money/finance/server/adapters/persistence/YamlFinanceDatastore.mjs';
import { BudgetCompilationService } from '../../../__app_modules/money/finance/server/application/BudgetCompilationService.mjs';
import { readContent } from './content.mjs';
import { dayName, minutesOf, scriptWeek } from './household/files.mjs';
import { openWindow } from './household/progress.mjs';
import { between, makeRandom, shiftDate } from './random.mjs';

const MONEY = readContent('finance/money');
const SPENDING = readContent('finance/spending');
const { accounts: ACCOUNTS, salary: SALARY, poem_sale: POEM_SALE, mortgage: MORTGAGE } = MONEY;

function budget(year) {
  const { incomeTags, ...lines } = readContent('finance/budget');
  return {
    timeframe: { start: `${year}-01-01`, end: `${year}-12-31` },
    accounts: [ACCOUNTS.checking.name, ACCOUNTS.card.name],
    closed: [],
    income: {
      salary: {
        amount: SALARY.yearly, payCheckCount: SALARY.paychecks_a_year, payFrequencyInDays: SALARY.days_between,
        firstPaycheckDate: firstPayday(year),
      },
      tags: incomeTags,
      extra: [],
    },
    ...lines,
  };
}

/** The first Friday of the year. */
function firstPayday(year) {
  let date = `${year}-01-01`;
  while (new Date(date + 'T00:00:00.000Z').getUTCDay() !== 5) date = shiftDate(date, 1);
  return date;
}

const cents = value => Math.round(value * 100) / 100;

/** One day's transactions, in the order of the day. */
function dayOfTransactions(date, seed) {
  const day = Number(date.slice(8));
  const random = makeRandom(`${seed}:finance:${date}`);
  const entries = [];
  const sincePayday = (Date.parse(date) - Date.parse(firstPayday(Number(date.slice(0, 4))))) / 86_400_000;
  const add = (time, description, tag, amount, type, account) => entries.push({ time, description, tag, amount: cents(amount), type, accountName: account.name });
  if (sincePayday >= 0 && sincePayday % SALARY.days_between === 0) {
    add(SALARY.time, SALARY.payer, SALARY.tag, SALARY.yearly / SALARY.paychecks_a_year, 'income', ACCOUNTS.checking);
  }
  for (const { payee, tag, day_of_month: due, amount, varies_by: spread = 0 } of MONEY.bills) {
    if (day === due) add(MONEY.bills_paid_at, payee, tag, amount + between(random, -spread, spread), 'expense', ACCOUNTS.checking);
  }
  if (day === POEM_SALE.day_of_month && random() < POEM_SALE.chance) {
    add(POEM_SALE.time, POEM_SALE.payer, POEM_SALE.tag, between(random, POEM_SALE.lowest, POEM_SALE.highest), 'income', ACCOUNTS.checking);
  }
  for (const { time, shop, tag, amount } of SPENDING[scriptWeek(date)][dayName(date)]) {
    add(time, shop, tag, amount * between(random, 0.93, 1.07), 'expense', ACCOUNTS.card);
  }
  return entries.sort((a, b) => a.time.localeCompare(b.time)).map(({ time, description, tag, amount, type, accountName }, index) => ({
    minute: minutesOf(time),
    row: {
      id: Number(date.replaceAll('-', '')) * 100 + index, date, description, amount,
      expenseAmount: type === 'income' ? -amount : amount,
      type, transactionType: type, accountName, tagNames: [tag], tags: tag, status: 'cleared',
    },
  }));
}

/** Money the family moved between its own accounts on a day: neither income nor spending. */
function transfersOn(date) {
  const [month, day] = [Number(date.slice(5, 7)), Number(date.slice(8))];
  return MONEY.transfers.filter(({ day_of_month: due, months }) => due === day && (!months || months.includes(month)))
    .map(({ what, from, to, amount }, index) => ({
      minute: minutesOf(MONEY.transfers_at),
      row: {
        id: Number(date.replaceAll('-', '')) * 100 + 90 + index, date, description: what, amount, expenseAmount: 0,
        type: 'transfer', transactionType: 'transfer', accountName: ACCOUNTS[from].name,
        fromAccount: { name: ACCOUNTS[from].name }, toAccount: { name: ACCOUNTS[to].name },
        tagNames: ['Transfer'], tags: 'Transfer', status: 'cleared',
      },
    }));
}

const loanPayment = date => ({
  id: Number(date.slice(0, 4)) * 100 + Number(date.slice(5, 7)), date, amount: MORTGAGE.monthly_payment,
  description: ACCOUNTS.mortgage.name, accountName: ACCOUNTS.mortgage.name, type: 'payment',
});

export async function seedFinance({ dataDir, today, now, seed, timeZone = 'UTC', dryRun = false }) {
  // Back to the first of January last year; the mortgage goes back further.
  const lastYear = `${Number(today.slice(0, 4)) - 1}-01-01`;
  const open = openWindow('finance', { dataDir, today, now, timeZone, days: (Date.parse(today) - Date.parse(lastYear)) / 86_400_000 });
  const rows = [];
  const payments = [];
  if (open.first) {
    for (let year = Number(lastYear.slice(0, 4)) - 3; year < Number(lastYear.slice(0, 4)); year += 1) {
      for (let month = 1; month <= 12; month += 1) payments.push(loanPayment(`${year}-${String(month).padStart(2, '0')}-01`));
    }
  }
  for (let date = open.startDay; date <= open.today; date = shiftDate(date, 1)) {
    rows.push(...[...dayOfTransactions(date, seed), ...transfersOn(date)].filter(({ minute }) => open.includes(date, minute)).map(({ row }) => row));
    if (date.endsWith('-01') && open.includes(date, minutesOf(MONEY.bills_paid_at))) payments.push(loanPayment(date));
  }
  if (dryRun) return { transactions: rows.length };

  const store = new YamlFinanceDatastore({
    configService: { getHouseholdPath: relative => path.join(dataDir, 'household', relative) },
  });
  const years = [Number(lastYear.slice(0, 4)), Number(today.slice(0, 4))];
  const settings = store.getBudgetConfig() ?? firstSettings(years);
  // A new year needs its own budget; the ones already there are the household's to change.
  const missing = settings.budget.some(({ timeframe }) => new Date(timeframe.start).getUTCFullYear() === years[1]) ? [] : [budget(years[1])];
  if (open.first || missing.length) store.saveBudgetConfig({ ...settings, budget: [...settings.budget, ...missing] });

  for (const [period, added] of Map.groupBy(rows, row => `${row.date.slice(0, 4)}-01-01`)) {
    const before = store.getTransactions(period) || [];
    const known = new Set(before.map(row => row.id));
    const fresh = added.filter(row => !known.has(row.id));
    if (fresh.length) store.saveTransactions(period, [...before, ...fresh]);
  }
  if (payments.length) {
    const before = store.getMortgageTransactions() || [];
    const known = new Set(before.map(row => row.id));
    const all = [...before, ...payments.filter(row => !known.has(row.id))];
    let owed = MORTGAGE.borrowed;
    for (const payment of all) owed = cents(owed * (1 + MORTGAGE.interest_rate / 12) - payment.amount);
    store.saveMortgageTransactions(all);
    const balances = store.getAccountBalances() || Object.values(ACCOUNTS);
    store.saveAccountBalances(balances.map(account => (account.name === ACCOUNTS.mortgage.name ? { ...account, balance: -owed } : account)));
  }

  // The budget page counts the days left in the month, so a new day needs new sums too.
  if (rows.length || payments.length || missing.length || open.startDay !== open.today) {
    await new BudgetCompilationService({ financeStore: store, logger: { info() {}, debug() {}, warn() {}, error: console.error } }).compile();
  }
  open.close();
  return { transactions: rows.length };
}

function firstSettings(years) {
  return {
    budget: years.map(budget),
    mortgage: {
      accountId: MORTGAGE.id, accounts: [ACCOUNTS.mortgage.name], mortgageStartValue: MORTGAGE.borrowed, startDate: `${years[0] - 3}-01-01`,
      interestRate: MORTGAGE.interest_rate, minimumPayment: MORTGAGE.monthly_payment, paymentPlans: MORTGAGE.plans,
    },
  };
}
