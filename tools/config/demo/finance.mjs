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
import { openWindow } from './household/progress.mjs';
import { between, makeRandom, shiftDate } from './random.mjs';
import { scriptDay } from './script.mjs';

const CHECKING = 'Harbor Checking';
const CARD = 'Everyday Card';
const SAVINGS = 'Family Savings';
const LOAN = 'Seaside House Mortgage';
const LOAN_START = 268000;
const SALARY = 74100;

// script day: [time, shop, tag, amount]. Day 0 is a Monday.
const SPENDING = {
  0: [['10:10', 'Green Valley Market', 'Groceries', 118.4], ['16:20', 'Humming Bee Music Studio', 'Lessons', 45]],
  1: [['08:35', 'Corner Bakery', 'Groceries', 14.2], ['17:05', 'Mill Road Fuel', 'Gas', 46.1]],
  2: [['12:30', 'Rough House Cafe', 'Dining', 27.8]],
  3: [['11:15', 'Honey & Spinach Stand', 'Groceries', 52.6], ['15:40', 'Hardware & Home', 'Household', 31.9]],
  4: [['18:45', 'The Lantern', 'Dining', 74.5]],
  5: [['09:50', 'Green Valley Market', 'Groceries', 146.3], ['14:10', 'Hundred Acre Books', 'Books', 24.75]],
  6: [['10:25', 'Corner Bakery', 'Groceries', 18.9]],
  7: [['10:05', 'Green Valley Market', 'Groceries', 97.2], ['16:20', 'Humming Bee Music Studio', 'Lessons', 45]],
  8: [['13:15', 'Linen Cupboard', 'Household', 42.5]],
  9: [['08:40', 'Corner Bakery', 'Groceries', 12.8], ['12:35', 'Rough House Cafe', 'Dining', 24.1]],
  10: [['11:20', 'Honey & Spinach Stand', 'Groceries', 61.4], ['17:15', 'Mill Road Fuel', 'Gas', 43.7]],
  11: [['18:30', 'Noodle House', 'Dining', 58.6]],
  12: [['09:45', 'Green Valley Market', 'Groceries', 152.7], ['13:30', 'Thread & Needle', 'Clothing', 88.4]],
  13: [['14:20', 'The Toy Chest', 'Gifts', 36.5]],
  14: [['10:15', 'Green Valley Market', 'Groceries', 104.9], ['16:20', 'Humming Bee Music Studio', 'Lessons', 45]],
  15: [['12:50', 'Hardware & Home', 'Household', 67.3]],
  16: [['12:25', 'Rough House Cafe', 'Dining', 29.6], ['17:40', 'Mill Road Fuel', 'Gas', 48.2]],
  17: [['11:10', 'Honey & Spinach Stand', 'Groceries', 48.8]],
  18: [['09:20', 'Coast Rail', 'Travel', 64], ['19:10', 'The Lantern', 'Dining', 81.2]],
  19: [['10:30', 'Seaside Inn', 'Travel', 168], ['15:25', 'Green Valley Market', 'Groceries', 121.5]],
  20: [['13:05', 'Corner Bakery', 'Groceries', 21.3]],
  21: [['10:20', 'Green Valley Market', 'Groceries', 109.6], ['16:20', 'Riverside Art Room', 'Lessons', 38]],
  22: [['08:30', 'Corner Bakery', 'Groceries', 13.6], ['15:10', 'Paper Lane', 'Gifts', 27.4]],
  23: [['12:40', 'Rough House Cafe', 'Dining', 26.3]],
  24: [['11:25', 'Honey & Spinach Stand', 'Groceries', 57.1], ['17:20', 'Mill Road Fuel', 'Gas', 44.9]],
  25: [['14:00', 'Linen Cupboard', 'Household', 54.8], ['18:35', 'Noodle House', 'Dining', 62.7]],
  26: [['09:55', 'Green Valley Market', 'Groceries', 138.2], ['13:45', 'Second Season', 'Clothing', 59.5]],
  27: [['10:35', 'Corner Bakery', 'Groceries', 16.4]],
};

// tag, payee, day of month, amount, spread
const BILLS = [
  ['Mortgage', 'Seaside House Mortgage', 1, 1840, 0],
  ['Electricity', 'Harbor Electric', 9, 128, 34],
  ['Water', 'Town Water Works', 12, 54, 9],
  ['Internet', 'Hometown Fiber', 15, 65, 0],
  ['Insurance', 'Harbor Insurance', 18, 212, 0],
  ['Giving', 'Neighbors Fund', 20, 250, 0],
];

function budget(year) {
  return {
    timeframe: { start: `${year}-01-01`, end: `${year}-12-31` },
    accounts: [CHECKING, CARD],
    closed: [],
    income: {
      salary: { amount: SALARY, payCheckCount: 26, payFrequencyInDays: 14, firstPaycheckDate: firstPayday(year) },
      tags: ['Income', 'Writing'],
      extra: [],
    },
    dayToDay: { amount: 2650, tags: ['Groceries', 'Gas', 'Dining', 'Household'] },
    monthly: [
      { label: 'Mortgage', amount: 1840, tags: ['Mortgage'] },
      { label: 'Utilities', amount: 250, tags: ['Electricity', 'Water', 'Internet'] },
      { label: 'Insurance', amount: 212, tags: ['Insurance'] },
      { label: 'Giving', amount: 250, tags: ['Giving'] },
    ],
    shortTerm: [
      { label: 'Trips', amount: 3200, flex: 1, tags: ['Travel'] },
      { label: 'Clothes', amount: 2100, flex: 0.5, tags: ['Clothing'] },
      { label: 'Lessons and books', amount: 2400, flex: 0.5, tags: ['Lessons', 'Books'] },
      { label: 'Gifts', amount: 900, flex: 0.25, tags: ['Gifts'] },
    ],
  };
}

/** The first Friday of the year. */
function firstPayday(year) {
  let date = `${year}-01-01`;
  while (new Date(date + 'T00:00:00.000Z').getUTCDay() !== 5) date = shiftDate(date, 1);
  return date;
}

const cents = value => Math.round(value * 100) / 100;

const minutesOf = clock => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5));

/** One day's transactions, in the order of the day: [time, payee, tag, amount, type, account]. */
function dayOfTransactions(date, seed) {
  const day = Number(date.slice(8));
  const random = makeRandom(`${seed}:finance:${date}`);
  const entries = [];
  const sincePayday = (Date.parse(date) - Date.parse(firstPayday(Number(date.slice(0, 4))))) / 86_400_000;
  if (sincePayday >= 0 && sincePayday % 14 === 0) entries.push(['06:05', 'Harbor Boatyard payroll', 'Income', SALARY / 26, 'income', CHECKING]);
  for (const [tag, payee, due, amount, spread] of BILLS) {
    if (day === due) entries.push(['07:30', payee, tag, amount + between(random, -spread, spread), 'expense', CHECKING]);
  }
  if (day === 22 && random() < 0.6) entries.push(['09:00', 'Poem sale: The Village Lantern', 'Writing', between(random, 60, 240), 'income', CHECKING]);
  for (const [time, shop, tag, amount] of SPENDING[scriptDay(date)]) {
    entries.push([time, shop, tag, amount * between(random, 0.93, 1.07), 'expense', CARD]);
  }
  return entries.sort(([a], [b]) => a.localeCompare(b)).map(([time, description, tag, amount, type, accountName], index) => ({
    minute: minutesOf(time),
    row: {
      id: Number(date.replaceAll('-', '')) * 100 + index, date, description, amount: cents(amount),
      expenseAmount: type === 'income' ? -cents(amount) : cents(amount),
      type, transactionType: type, accountName, tagNames: [tag], tags: tag, status: 'cleared',
    },
  }));
}

const loanPayment = date => ({
  id: Number(date.slice(0, 4)) * 100 + Number(date.slice(5, 7)), date, amount: 1840, description: LOAN, accountName: LOAN, type: 'payment',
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
    rows.push(...dayOfTransactions(date, seed).filter(({ minute }) => open.includes(date, minute)).map(({ row }) => row));
    if (date.endsWith('-01') && open.includes(date, 450)) payments.push(loanPayment(date));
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
    let owed = LOAN_START;
    for (const payment of all) owed = cents(owed * (1 + 0.045 / 12) - payment.amount);
    store.saveMortgageTransactions(all);
    const balances = store.getAccountBalances() || [
      { name: CHECKING, balance: 3184.27 }, { name: CARD, balance: -842.6 }, { name: SAVINGS, balance: 9640 }, { name: LOAN },
    ];
    store.saveAccountBalances(balances.map(account => (account.name === LOAN ? { ...account, balance: -owed } : account)));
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
      accountId: 'seaside-house', accounts: [LOAN], mortgageStartValue: LOAN_START, startDate: `${years[0] - 3}-01-01`,
      interestRate: 0.045, minimumPayment: 1840,
      paymentPlans: [
        { id: 'standard', title: 'Regular payments', subtitle: 'No extra payments' },
        { id: 'extra', title: 'A little extra', subtitle: '$200 more each month', payments: [{ amount: 200, regular: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] }] },
      ],
    },
  };
}
