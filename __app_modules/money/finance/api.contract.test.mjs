import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { financeFixture } from '../../../tests/_lib/api-contract/financeFixture.mjs';
import { FinanceApiService } from './server/application/FinanceApiService.mjs';
import { createStrongSignInCheck } from '#composition/access/strongSignIn.mjs';
import { compileContracts } from '#composition/access/contractCatalog.mjs';

it('reconciles financial reads and mutations with the mounted household guards', async () => {
  const day = { spending: 500, budget: 800, balance: 300 };
  const budget = { budgetStart: '2026-01-01', budgetEnd: '2026-03-31', accounts: ['Checking'],
    totalBudget: { income: 5000, spending: 2500 }, shortTermStatus: { budget: 1000, spending: 500, balance: 500 },
    dayToDayBudget: { '2026-01': { ...day, transactions: [] } } };
  const mortgage = { balance: 250000, interestRate: 0.065, totalPaid: 50000, paymentPlans: [] };
  const finances = { budgets: { '2026-01-01': budget }, mortgage };
  const account = { name: 'Checking', balance: 5000 };
  const transactions = [{ id: '1', date: '2026-01-15', amount: 50, description: 'Groceries' }];
  const memos = {};
  let pairs = [];
  const store = { getBudgetConfig: () => ({ budget: [{ accounts: ['Checking'] }], mortgage: {} }),
    getCompiledFinances: () => finances, getAccountBalances: () => [account], getTransactions: () => transactions,
    listBudgetPeriods: () => ['2026-01-01'], getMemos: () => memos, getPairs: () => pairs,
    saveMemo: vi.fn((id, memo) => { memos[id] = memo; }),
    addPair: vi.fn(pair => { pairs.push(pair); }), removePair: vi.fn((debit, credit) => { pairs = pairs.filter(p => p.debit !== debit || p.credit !== credit); }) };
  const provider = { isConfigured: () => true, getAccountBalances: vi.fn(() => [account]), findInRange: vi.fn(() => transactions),
    updateTransaction: vi.fn(() => ({ success: true })), getMetrics: () => ({ totals: { requests: 1, errors: 0 }, uptime: { ms: 10 } }) };
  const harvest = { harvest: vi.fn(() => ({ status: 'success', details: { budgetPeriods: [], accounts: ['Checking'], accountBalances: 1,
    mortgageTransactions: null, categorization: null, compilation: null, rebalance: null } })) };
  const compilation = { compile: vi.fn(() => finances) };
  const original = { id: '1', date: '2026-01-15', originalDescription: 'GROCERY STORE' };
  const categorization = { preview: vi.fn(() => ({ suggestions: [{ ...original, suggestedName: 'Groceries', suggestedCategory: 'Food' }], failed: [] })),
    categorize: vi.fn(() => ({ processed: [{ ...original, friendlyName: 'Groceries', category: 'Food' }], failed: [], skipped: [] })) };
  const payroll = { sync: vi.fn(() => ({ status: 'partial_success', paychecksFound: 2, newPaychecks: 1, transactionsUploaded: 1,
    uploadFailures: [{ date: '2026-01-01', amount: 1, type: 'expense', desc: 'Fixture', error: 'Provider unavailable' }] })) };
  const service = new FinanceApiService({ store, provider, harvestService: harvest, compilationService: compilation,
    categorizationService: categorization, payrollService: payroll, currentMonth: () => '2026-01', timestamp: () => '2026-01-15 12:00:00',
    defaultHouseholdId: () => 'fixture', logger: {} });
  const { app, state, member, identity, guard, grants, rows, manifests, catalog, validate } = await financeFixture({ financeService: service });
  const call = request(app);
  const prefix = '/api/v1/finance';
  for (const [path, route] of [['', ''], ['/data', '/data'], ['/data/daytoday', '/data/daytoday'], ['/accounts', '/accounts'],
    ['/transactions', '/transactions'], ['/budgets', '/budgets'], ['/budgets/2026-01-01', '/budgets/{budgetId}'], ['/mortgage', '/mortgage'],
    ['/metrics', '/metrics'], ['/memos', '/memos'], ['/pairs', '/pairs']]) {
    validate('get', prefix + route, await call.get(prefix + path).expect(200));
    validate('head', prefix + route, await call.head(prefix + path).expect(200));
  }
  validate('get', prefix + '/accounts', await call.get(prefix + '/accounts?refresh=true').expect(200));
  expect(provider.getAccountBalances).toHaveBeenCalledOnce();
  validate('get', prefix + '/transactions', await call.get(prefix + '/transactions?startDate=2026-01-01').expect(200));
  expect(provider.findInRange).toHaveBeenCalledOnce();
  const mutate = async (method, path, route, body) => validate(method, prefix + route, await call[method](prefix + path).send(body).expect(200), body);
  await mutate('post', '/transactions/1', '/transactions/{id}', { memo: 'Fixture memo' });
  await mutate('post', '/memos/1', '/memos/{transactionId}', { memo: 'Rent', effectiveDate: '2026-01-01' });
  expect(memos).toEqual({ 1: { memo: 'Rent', effectiveDate: '2026-01-01' } });
  await mutate('post', '/pairs', '/pairs', { debit: 1, credit: 2, desc: 'transfer' });
  expect(pairs).toEqual([{ debit: 1, credit: 2, desc: 'transfer' }]);
  await mutate('delete', '/pairs', '/pairs', { debit: 1, credit: 2 });
  expect(pairs).toEqual([]);
  await mutate('post', '/refresh', '/refresh', { skipCategorization: true });
  await mutate('post', '/compile', '/compile', { household: 'fixture' });
  await mutate('post', '/categorize', '/categorize', { preview: true });
  await mutate('post', '/categorize', '/categorize', { preview: false });
  await mutate('post', '/payroll/sync', '/payroll/sync', { token: 'fixture-token' });

  const before = structuredClone(memos);
  state.authenticated = false;
  await call.post(prefix + '/memos/1').send({ memo: 'Denied' }).expect(401);
  state.authenticated = true;
  state.current = false;
  await call.post(prefix + '/memos/1').send({ memo: 'Denied' }).expect(401);
  state.current = true;
  await call.post(prefix + '/memos/1').send({ memo: 'Denied', household: 'foreign' }).expect(403);
  const index = grants.findIndex(grant => grant.action === 'finance.memo.write');
  const [grant] = grants.splice(index, 1);
  await call.post(prefix + '/memos/1').send({ memo: 'Denied' }).expect(403);
  grants.push(grant);
  state.household = member.householdId = identity.householdId = 'secondary';
  await call.post(prefix + '/transactions/1').send({ memo: 'Denied' }).expect(403);
  await call.get(prefix + '/accounts?refresh=true').expect(403);
  state.household = member.householdId = identity.householdId = 'fixture';
  expect(provider.updateTransaction).toHaveBeenCalledOnce();
  expect(memos).toEqual(before);
  // A stale leaf cannot be admitted by a legacy role after the mounted guard disappears.
  const guardLayer = app.router.stack.find(layer => layer.handle === guard);
  app.router.stack.splice(app.router.stack.indexOf(guardLayer), 1);
  await call.post(prefix + '/memos/1').send({ memo: 'Denied' }).expect(403);
  expect(memos).toEqual(before);
  const stale = rows.map(row => row.operation === 'POST /api/v1/finance/memos/:transactionId' ? { ...row, mountedBinding: undefined } : row);
  expect(compileContracts({ catalog, manifests, rows: stale }).issues).not.toEqual([]);
});

it('keeps independent current strong sign-in requirements after compilation', async () => {
  const overview = vi.fn(() => ({ household: 'fixture', budgetCount: 0, hasMortgage: false, accounts: [], configured: false }));
  const sessionStore = { resolve: vi.fn(() => ({ authMethod: 'password', factorRevision: 3 })) };
  const accountFactors = { currentRevision: vi.fn(async () => 3) };
  const strongSignIn = createStrongSignInCheck({ policyFor: () => ({ finance: true }), sessionStore, accountFactors });
  const { app } = await financeFixture({ financeService: { overview }, strongSignIn });
  const call = request(app);
  await call.get('/api/v1/finance').expect(403, { code: 'strong_sign_in_required' });
  sessionStore.resolve.mockReturnValue({ authMethod: 'passkey', factorRevision: 2 });
  await call.head('/api/v1/finance').expect(403);
  expect(overview).not.toHaveBeenCalled();
  sessionStore.resolve.mockReturnValue({ authMethod: 'passkey', factorRevision: 3 });
  await call.get('/api/v1/FINANCE/').expect(200);
  await call.head('/api/v1/finance').expect(200);
  expect(overview).toHaveBeenCalledTimes(2);
  sessionStore.resolve.mockReturnValue(null);
  await call.get('/api/v1/finance').expect(401);
  expect(overview).toHaveBeenCalledTimes(2);
});
