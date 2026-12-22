/**
 * Two calendar years of made-up family finances. The app's own budget code
 * compiles them, so every figure on the Finance screen is a real calculation.
 */
import path from 'node:path';
import { YamlFinanceDatastore } from '../../../__app_modules/money/finance/server/adapters/persistence/YamlFinanceDatastore.mjs';
import { BudgetCompilationService } from '../../../__app_modules/money/finance/server/application/BudgetCompilationService.mjs';
import { between, makeRandom, pick, shiftDate } from './random.mjs';

const CHECKING = 'Harbor Checking';
const CARD = 'Everyday Card';
const SAVINGS = 'Family Savings';
const LOAN = 'Seaside House Mortgage';
const SALARY = 74100;

// tag, shops, chance per day, low, high, account
const SPENDING = [
  ['Groceries', ['Green Valley Market', 'Corner Bakery', 'Honey & Spinach Stand'], 0.5, 24, 176],
  ['Gas', ['Mill Road Fuel'], 0.15, 30, 58],
  ['Dining', ['Rough House Cafe', 'The Lantern', 'Noodle House'], 0.2, 18, 92],
  ['Household', ['Hardware & Home', 'Linen Cupboard'], 0.13, 12, 88],
  ['Clothing', ['Thread & Needle', 'Second Season'], 0.075, 28, 140],
  ['Books', ['Hundred Acre Books', 'Paper Lane'], 0.08, 9, 52],
  ['Lessons', ['Humming Bee Music Studio', 'Riverside Art Room'], 0.1, 35, 70],
  ['Travel', ['Coast Rail', 'Seaside Inn'], 0.024, 120, 420],
  ['Gifts', ['The Toy Chest', 'Paper Lane'], 0.045, 18, 95],
];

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

function yearOfTransactions(year, today, seed) {
  const random = makeRandom(`${seed}:finance:${year}`);
  const rows = [];
  let serial = 0;
  const add = (date, description, tag, amount, type, accountName) => rows.push({
    id: year * 100000 + (serial += 1), date, description, amount: cents(amount),
    expenseAmount: type === 'income' ? -cents(amount) : cents(amount),
    type, transactionType: type, accountName, tagNames: [tag], tags: tag, status: 'cleared',
  });
  let payday = firstPayday(year);
  for (let date = `${year}-01-01`; date <= `${year}-12-31`; date = shiftDate(date, 1)) {
    const day = Number(date.slice(8));
    // The amounts are drawn for the whole year, so an entry never changes once its day has passed.
    if (date === payday) { add(date, 'Harbor Boatyard payroll', 'Income', SALARY / 26, 'income', CHECKING); payday = shiftDate(payday, 14); }
    if (day === 22 && random() < 0.6) add(date, 'Poem sale: The Gloomy Gazette', 'Writing', between(random, 60, 240), 'income', CHECKING);
    for (const [tag, payee, due, amount, spread] of BILLS) {
      if (day === due) add(date, payee, tag, amount + between(random, -spread, spread), 'expense', CHECKING);
    }
    for (const [tag, shops, chance, low, high] of SPENDING) {
      if (random() < chance) add(date, pick(random, shops), tag, between(random, low, high), 'expense', CARD);
    }
  }
  return rows.filter(row => row.date <= today);
}

function mortgagePayments(today, thisYear) {
  const rows = [];
  for (let year = thisYear - 4, month = 1; ; month += 1) {
    if (month > 12) { month = 1; year += 1; }
    const date = `${year}-${String(month).padStart(2, '0')}-01`;
    if (date > today) return rows;
    rows.push({ id: year * 100 + month, date, amount: 1840, description: LOAN, accountName: LOAN, type: 'payment' });
  }
}

export async function seedFinance({ dataDir, today, seed, dryRun = false }) {
  const year = Number(today.slice(0, 4));
  const years = [year - 1, year];
  const transactions = Object.fromEntries(years.map(value => [value, yearOfTransactions(value, today, seed)]));
  const count = years.reduce((total, value) => total + transactions[value].length, 0);
  if (dryRun) return { transactions: count };

  const payments = mortgagePayments(today, year);
  const store = new YamlFinanceDatastore({
    configService: { getHouseholdPath: relative => path.join(dataDir, 'household', relative) },
  });
  store.saveBudgetConfig({
    budget: years.map(budget),
    mortgage: {
      accountId: 'seaside-house', accounts: [LOAN], mortgageStartValue: 268000, startDate: `${year - 4}-01-01`,
      interestRate: 0.045, minimumPayment: 1840,
      paymentPlans: [
        { id: 'standard', title: 'Regular payments', subtitle: 'No extra payments' },
        { id: 'extra', title: 'A little extra', subtitle: '$200 more each month', payments: [{ amount: 200, regular: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] }] },
      ],
    },
  });
  for (const value of years) store.saveTransactions(`${value}-01-01`, transactions[value]);
  let owed = 268000;
  for (const payment of payments) owed = cents(owed * (1 + 0.045 / 12) - payment.amount);
  store.saveMortgageTransactions(payments);
  store.saveAccountBalances([
    { name: CHECKING, balance: 3184.27 }, { name: CARD, balance: -842.6 },
    { name: SAVINGS, balance: 9640 }, { name: LOAN, balance: -owed },
  ]);
  const { budgets } = await new BudgetCompilationService({ financeStore: store, logger: { info() {}, debug() {}, warn() {}, error: console.error } }).compile();
  return { transactions: count, budgets: Object.keys(budgets).length };
}
