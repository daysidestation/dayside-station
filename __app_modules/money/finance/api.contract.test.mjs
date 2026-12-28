import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { liveBrowserAccess } from '#api/middleware/liveBrowserAccess.mjs';
import { permissionGate } from '#api/middleware/permissionGate.mjs';
import request from 'supertest';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import { createFinanceApiRouter } from './server/composition/financeApi.mjs';
import { expect, it, onTestFinished, vi } from 'vitest';
import { financeFixture } from '../../../tests/_lib/api-contract/financeFixture.mjs';
import { FinanceApiService } from './server/application/FinanceApiService.mjs';
import { BudgetCompilationService } from './server/application/BudgetCompilationService.mjs';
import { Transaction } from './server/domain/entities/Transaction.mjs';
import { validateApiPayload } from '#composition/access/openApiValidation.mjs';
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

it('documents actual compiled budgets containing anticipated and recorded transactions', async () => {
  const config = { budget: [{
    timeframe: { start: '2026-01-01', end: '2026-03-31' },
    accounts: ['Checking'],
    income: {
      salary: { amount: 60000, payCheckCount: 24, payFrequencyInDays: 14, firstPaycheckDate: '2026-01-10' },
      tags: ['Income'],
      rsu: { withholdingRate: 0.2, vests: [{ date: '2026-02', shares: 10, price: 20 }] },
      extra: [],
    },
    dayToDay: { amount: 800, tags: ['Groceries'] },
    monthly: [{ label: 'Rent', amount: 1500, tags: ['Rent'] }],
    shortTerm: [{ label: 'Travel', amount: 500, flex: 1, tags: ['Travel'] }],
  }], mortgage: {
    mortgageStartValue: 100000, accountId: 'fixture-mortgage', accounts: ['Mortgage'],
    startDate: '2025-12-01', interestRate: 0.05, minimumPayment: 1250,
    paymentPlans: [{ id: 'standard', title: 'Standard' }],
  } };
  const transactions = [
    { id: '1', date: '2026-01-10', amount: 2500, expenseAmount: -2500, description: 'Paycheck', tagNames: ['Income'], type: 'income' },
    { id: '2', date: '2026-01-12', amount: 50, expenseAmount: 50, description: 'Groceries', tagNames: ['Groceries'], type: 'expense' },
  ];
  let finances;
  const store = {
    getBudgetConfig: () => config, getTransactions: () => structuredClone(transactions),
    getAccountBalances: () => [{ name: 'Mortgage', balance: -99000 }], getMortgageTransactions: () => [],
    getMortgageStatements: () => ({ statements: { '2026-01': {
      statementDate: '2026-01-05', principalBalance: 99000,
      transactions: [{ date: '2026-01-01', principal: 1000, interest: 250, escrow: 0, total: 1250 }],
    } } }),
    getPairs: () => [], applyMemos: rows => rows, saveCompiledFinances: value => { finances = value; },
    getCompiledFinances: () => finances,
  };
  const compiler = new BudgetCompilationService({ financeStore: store, logger: {} });
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    vi.setSystemTime(new Date('2026-01-15T12:00:00Z'));
    await compiler.compile('fixture');
  } finally {
    vi.useRealTimers();
  }
  const budget = finances.budgets['2026-01-01'];
  expect(budget.monthlyBudget['2026-01'].incomeTransactions).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: '1' }),
    expect.objectContaining({ description: 'Anticipated Paycheck' }),
  ]));
  expect(budget.monthlyBudget['2026-02'].incomeTransactions).toContainEqual(
    expect.objectContaining({ description: 'Anticipated RSU Vesting' }));
  const anticipatedDay = budget.dayToDayBudget['2026-01'].transactions.find(row => row.description === 'Anticipated Day-to-Day Spending');
  expect(anticipatedDay).toBeDefined();
  expect(anticipatedDay.id).toBeUndefined();
  expect(finances.mortgage.transactions).toContainEqual(expect.objectContaining({ source: 'statement', principal: 1000 }));
  expect(finances.mortgage.transactions[0].id).toBeUndefined();

  const service = new FinanceApiService({ store, currentMonth: () => '2026-01' });
  const { app, validate } = await financeFixture({ financeService: service });
  const call = request(app);
  validate('get', '/api/v1/finance/data', await call.get('/api/v1/finance/data').expect(200));
  validate('get', '/api/v1/finance/budgets/{budgetId}', await call.get('/api/v1/finance/budgets/2026-01-01').expect(200));
  validate('get', '/api/v1/finance/data/daytoday', await call.get('/api/v1/finance/data/daytoday').expect(200));
  validate('get', '/api/v1/finance/mortgage', await call.get('/api/v1/finance/mortgage').expect(200));
});

it('documents provider transactions with no associated account', async () => {
  const transaction = new Transaction({ id: 'fixture', date: '2026-01-15', amount: 1, description: 'Fixture purchase' });
  const provider = { isConfigured: () => true, findInRange: () => [transaction] };
  const service = new FinanceApiService({ provider });
  const { app, validate, compiled } = await financeFixture({ financeService: service });
  const response = await request(app).get('/api/v1/finance/transactions?startDate=2026-01-01').expect(200);
  expect(response.body.transactions[0].accountId).toBeNull();
  validate('get', '/api/v1/finance/transactions', response);
  const missingId = structuredClone(response.body);
  delete missingId.transactions[0].id;
  const schema = compiled.openApi.paths['/api/v1/finance/transactions'].get.responses['200'].content['application/json'].schema;
  expect(validateApiPayload(schema, missingId, compiled.openApi)).not.toEqual([]);
});

it('documents each explicit finance router failure with its established response', async () => {
  const fail = () => { throw new Error('Fixture service failure'); };
  const financeService = Object.fromEntries(['overview', 'compiled', 'dayToDay', 'budgets', 'budget', 'mortgage',
    'saveMemo', 'memos', 'pairs', 'addPair', 'removePair'].map(name => [name, fail]));
  const { app, compiled } = await financeFixture({ financeService });
  const call = request(app);
  const prefix = '/api/v1/finance';
  for (const [path, route, message] of [
    ['', '', 'Failed to load finance config'],
    ['/data', '/data', 'Failed to load finances'],
    ['/data/daytoday', '/data/daytoday', 'Failed to load day-to-day budget'],
    ['/budgets', '/budgets', 'Failed to load budgets'],
    ['/budgets/2026-01-01', '/budgets/{budgetId}', 'Failed to load budget detail'],
    ['/mortgage', '/mortgage', 'Failed to load mortgage data'],
    ['/memos', '/memos', 'Failed to load memos'],
    ['/pairs', '/pairs', 'Failed to load pairs'],
  ]) {
    const result = await call.get(prefix + path).expect(500, { error: message });
    const operation = compiled.openApi.paths[prefix + route];
    expect(operation.get.responses['500']).toBeDefined();
    expect(validateApiPayload(operation.get.responses['500'].content['application/json'].schema, result.body, compiled.openApi)).toEqual([]);
    await call.head(prefix + path).expect(500);
    expect(operation.head.responses['500']).toHaveProperty('description');
  }
  for (const [method, path, route, body, message] of [
    ['post', '/memos/1', '/memos/{transactionId}', { memo: 'fixture' }, 'Failed to save memo'],
    ['post', '/pairs', '/pairs', { debit: 1, credit: 2 }, 'Failed to create pair'],
    ['delete', '/pairs', '/pairs', { debit: 1, credit: 2 }, 'Failed to delete pair'],
  ]) {
    const result = await call[method](prefix + path).send(body).expect(500, { error: message });
    const response = compiled.openApi.paths[prefix + route][method].responses['500'];
    expect(response).toBeDefined();
    expect(validateApiPayload(response.content['application/json'].schema, result.body, compiled.openApi)).toEqual([]);
  }
});

const layoutPath = '/api/v1/finance/dashboard-layout';
const custom = { version: 1, home: 'main', tabs: [{ id: 'main', label: 'Main', fit: true,
  tiles: { savings: { type: 'savings' } }, rows: [{ tiles: ['savings'] }] }] };

function preferenceStore() {
  const entries = new Map();
  return { user: {
    readStrictEntry: vi.fn((path, owner) => entries.get(owner + '/' + path) ?? { found: false }),
    writeAtomic: vi.fn((path, value, owner) => {
      entries.set(owner + '/' + path, { found: true, value });
      return true;
    }),
  } };
}

it('isolates writes and rejects stale drafts', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'finance-dashboard-'));
  onTestFinished(() => fs.rmSync(root, { recursive: true, force: true }));
  const configService = { getDataDir: () => root };
  const session = (owner, household) => financeFixture({ dataService: new DataService({ configService }), owner, household });
  const alice = await session('alice', 'fixture');
  const bob = await session('bob', 'fixture');
  const otherHousehold = await session('alice', 'secondary');
  const read = async ({ app, validate }) => {
    const response = await request(app).get(layoutPath).expect(200);
    validate('get', layoutPath, response);
    return response.body;
  };
  const put = async ({ app, validate }, body) => {
    const response = await request(app).put(layoutPath).send(body);
    validate('put', layoutPath, response, body);
    return response;
  };
  const save = (who, revision, layout) => put(who, { revision, layout });
  const reset = (who, revision) => put(who, { revision, useDefault: true });
  // The browser opened Alice's editor, then credentials or active household changed.
  const initial = await read(alice);
  expect(initial.status).toBe('default');
  for (const changed of [bob, otherHousehold]) {
    expect((await save(changed, initial.revision, custom)).status).toBe(409);
    expect((await read(changed)).layout).toBeNull();
  }
  const created = await save(alice, initial.revision, custom);
  expect(created.status).toBe(200);
  expect((await save(alice, initial.revision, custom)).status).toBe(409);
  const saved = await read(await session('alice', 'fixture'));
  expect(saved).toMatchObject({ owner: 'alice', household: 'fixture', status: 'custom', layout: custom });
  expect(saved.revision).toBe(created.body.revision);

  // Identical saved documents must also reject another scope's revision.
  const edited = { ...custom, tabs: [{ ...custom.tabs[0], label: 'Edited' }] };
  for (const changed of [bob, otherHousehold]) {
    const result = await save(changed, (await read(changed)).revision, custom);
    expect(result.status).toBe(200);
    expect((await save(changed, saved.revision, edited)).status).toBe(409);
    expect((await reset(changed, saved.revision)).status).toBe(409);
    expect(await read(changed)).toEqual(result.body);
  }
  const restored = await reset(alice, saved.revision);
  expect(restored.status).toBe(200);
  expect(await read(alice)).toMatchObject({ status: 'default', layout: null, revision: restored.body.revision });
  const revision = restored.body.revision;
  expect(revision).not.toBe(initial.revision);
  const writes = await Promise.all([save(alice, revision, custom), save(alice, revision, custom)]);
  expect(writes.map(r => r.status).sort()).toEqual([200, 409]);
});

it('requires an authorized account and explicitly resets invalid preferences', async () => {
  const dataService = preferenceStore();
  const { app, state, grants, validate, member } = await financeFixture({ dataService });
  const call = request(app);
  const put = body => call.put(layoutPath).send(body);
  const reset = { revision: 'absent', useDefault: true };
  state.authenticated = false;
  await call.get(layoutPath).expect(401);
  await put(reset).expect(401);
  state.authenticated = true;
  await call.get(layoutPath + '?household=foreign').expect(403);
  const [grant] = grants.splice(grants.findIndex(g => g.action === 'finance.full.read'), 1);
  await call.get(layoutPath).expect(403);
  await put(reset).expect(403);
  grants.push(grant);
  member.storageKey = 'alice-storage';
  validate('head', layoutPath, await call.head(layoutPath).expect(200));
  for (const body of [{ ...reset, owner: 'bob' }, { ...reset, layout: custom }, { layout: custom },
    { revision: 'absent', layout: { ...custom, balances: [] } }]) await put(body).expect(422);
  expect(dataService.user.writeAtomic).not.toHaveBeenCalled();
  dataService.user.readStrictEntry.mockReturnValue({ found: true, value: { version: 99 } });
  const { body } = await call.get(layoutPath).expect(200);
  expect(body).toMatchObject({ status: 'invalid', layout: null, revision: expect.any(String) });
  await put(reset).expect(409);
  await put({ revision: body.revision, layout: custom }).expect(409);
  await put({ ...reset, revision: body.revision }).expect(200);
  expect(dataService.user.writeAtomic).toHaveBeenCalledWith('finance/fixture/dashboard',
    { version: 1, useDefault: true }, 'alice-storage');
  dataService.user.writeAtomic.mockReturnValue(false);
  await put({ ...reset, revision: body.revision }).expect(503);
  dataService.user.readStrictEntry.mockImplementation(() => { throw new Error('offline'); });
  await call.get(layoutPath).expect(503);
  await put(reset).expect(503);
});

it('binds a signed-in legacy role to its own household through the Finance gates', async () => {
  const dataService = preferenceStore();
  const { app, state, compiled } = await financeFixture({ dataService });
  state.enabled = false;
  state.authenticated = false;
  state.user = { sub: 'alice', hid: 'fixture', sid: 'session' };
  const call = request(app);
  const initial = await call.get(layoutPath).expect(200);
  const draft = { revision: initial.body.revision, layout: custom };
  await call.put(layoutPath).send(draft).expect(200);
  expect(dataService.user.readStrictEntry).toHaveBeenCalledWith('finance/fixture/dashboard', 'alice');

  const appRoutes = { finance: ['finance/*'] };
  const live = express().use(express.json(), (req, _res, next) => {
    req.householdId = 'fixture';
    req.user = state.user;
    req.roles = state.roles;
    next();
  }).use('/api/v1', liveBrowserAccess({ policy: { enabled: () => false }, appRoutes }),
    permissionGate({ roles: { legacy: { apps: ['finance'] } }, appRoutes }))
    .use('/api/v1/finance', createFinanceApiRouter({ financeServices: {}, dataService }));
  const legacy = request(live);
  const saved = await legacy.get(layoutPath).expect(200);
  expect(saved.body).toMatchObject({ owner: 'alice', household: 'fixture', layout: custom });
  await legacy.put(layoutPath).send({ revision: saved.body.revision, useDefault: true }).expect(200);
  dataService.user.readStrictEntry.mockClear();
  for (const client of [legacy, call]) {
    state.roles = ['legacy'];
    state.user = { sub: 'alice', hid: 'foreign', sid: 'session' };
    await client.put(layoutPath).send(draft).expect(403, { code: 'forbidden' });
    state.user.hid = 'fixture';
    await client.get(layoutPath + '?household=foreign').expect(403);
    delete state.user.sid;
    await client.get(layoutPath).expect(401, { code: 'unauthenticated' });
    state.roles = [];
    for (const [status, error] of [[403, 'Insufficient permissions'], [401, 'Authentication required']]) {
      if (status === 401) state.user = undefined;
      for (const method of ['get', 'put']) {
        const result = await client[method](layoutPath).expect(status, { error });
        const schema = compiled.openApi.paths[layoutPath][method].responses[status].content['application/json'].schema;
        expect(validateApiPayload(schema, result.body, compiled.openApi)).toEqual([]);
      }
    }
  }
  expect(dataService.user.readStrictEntry).not.toHaveBeenCalled();
});
