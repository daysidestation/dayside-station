// @vitest-environment node
import { createAuthorization } from '../../../../__capabilities/authorization/server/public.mjs';
import { expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import express from 'express';
import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { sensitiveBrowserAccess } from '#api/middleware/sensitiveBrowserAccess.mjs';
import { permissionGate } from '#api/middleware/permissionGate.mjs';
import createCostRouter from '#api/v1/routers/cost.mjs';
import { FinanceApiService } from '../../../../__app_modules/money/finance/server/application/FinanceApiService.mjs';
import { YamlFinanceDatastore } from '../../../../__app_modules/money/finance/server/adapters/persistence/YamlFinanceDatastore.mjs';
import { createFinanceRouter } from '../../../../__app_modules/money/finance/server/api/finance.mjs';
import { browserAccess } from '#composition/access/browserSurfaceInventory.mjs';

it('Protect browser entry and APIs', async ({ onTestFinished }) => {
  let householdId = 'secondary';
  const catalog = createFoundationActionCatalog();
  const member = { active: true, householdId, personId: 'alice', accountId: 'alice', ageClass: 'adult', roles: ['member'], revision: 1 };
  const identity = { session: { id: 's' }, householdId, membership: member, actor: { kind: 'account', id: 'alice' },
    evidence: [{ kind: 'session', ref: 's', expiresAt: 100 }] };
  const grants = ['finance.enter', 'finance.overview.read', 'finance.accounts.read', 'finance.transaction.write', 'finance.full.read', 'finance.memo.write'].map(action => ({
    id: action, action, scope: 'household', grantee: { kind: 'person', id: 'alice' }, effect: 'allow',
  }));
  const policies = { read: () => ({ revision: 4, grants, householdId }) };
  const accessService = new AccessService({ catalog, policies, clock: () => 1, memberships: { forAccount: () => member } });
  const scope = { policies, accessService };
  const { apps, revision } = await browserAccess(identity, scope);
  expect(revision).toBe(4);
  expect(apps).not.toContain('admin');
  expect(apps).toContain('finance');
  const fixture = mkdtempSync(join(tmpdir(), 'finance-surface-'));
  onTestFinished(() => rmSync(fixture, { recursive: true, force: true }));
  const store = new YamlFinanceDatastore({ configService: {
    getHouseholdPath: (name, id) => join(fixture, id, name),
  } });
  store.saveBudgetConfig({ budget: [{ accounts: ['secondary-account'] }] }, householdId);
  store.saveMemo('tx', 'primary original', 'primary');
  const financeService = new FinanceApiService({ store, defaultHouseholdId: () => 'primary' });
  const overview = vi.spyOn(financeService, 'overview');
  const saveMemo = vi.spyOn(financeService, 'saveMemo');
  const updateTransaction = vi.spyOn(financeService, 'updateTransaction');
  const dashboard = vi.fn(() => ({ total: 123 }));
  const appRoutes = { finance: ['finance/*', 'cost/*', 'ledger/*'] };
  const guard = sensitiveBrowserAccess({
    appRoutes, installationHousehold: 'primary',
    scopedAuth: { catalog, accessService, authorization: ports => createAuthorization({ catalog, accessService, ...ports }), routes: { enabledFor: () => true, isCurrent: () => true } },
    browserCutover: { surface: () => ({ enabledFor: () => true, captureAvailability: () => () => {} }) },
  });
  // Every captured financial operation must have a guard at the installed mount.
  const operations = catalog.surfaces().filter(row => row.channel === 'http' && row.surfaceId === 'finance-household');
  expect(guard.stack.filter(layer => layer.route).flatMap(layer =>
    Object.keys(layer.route.methods).map(method => `${method.toUpperCase()} /api/v1${layer.route.path}`)).sort())
    .toEqual(operations.map(row => row.operation).sort());
  const app = express().use(express.json(), (req, res, next) => {
    Object.assign(req, { authIdentity: identity, householdId });
    next();
  });
  app.use('/api/v1', guard, permissionGate({ roles: {}, appRoutes, requireAdmission: true }));
  app.use('/api/v1/finance', createFinanceRouter({ financeService }));
  app.use('/api/v1/cost', createCostRouter({ costApiService: { dashboard } }));
  await request(app).get('/api/v1/finance').expect(200, {
    household: householdId, budgetCount: 1, hasMortgage: false, accounts: ['secondary-account'], configured: false,
  });
  await request(app).head('/api/v1/FINANCE/').expect(200);
  await request(app).get('/api/v1/finance?household=primary').expect(403);
  await request(app).get('/api/v1/admin/config').expect(403);
  await request(app).get('/api/v1/finance/accounts?refresh=true').expect(403);
  await request(app).get('/api/v1/automotive/vehicles').expect(403);
  await request(app).get('/api/v1/cost/dashboard').expect(403);
  await request(app).head('/api/v1/cost/dashboard').expect(403);
  expect(dashboard).not.toHaveBeenCalled();
  await request(app).post('/api/v1/finance/memos/tx').send({ household: 'primary', memo: 'edit' }).expect(403);
  await request(app).post('/api/v1/finance/transactions/tx').send({ memo: 'provider edit' }).expect(403);
  expect(updateTransaction).not.toHaveBeenCalled();
  expect(store.getMemos(householdId)).toEqual({});
  await request(app).post('/api/v1/finance/memos/tx').send({ memo: 'mine' }).expect(200, { ok: true, transactionId: 'tx', memo: 'mine' });
  expect(saveMemo.mock.calls).toEqual([[householdId, 'tx', { memo: 'mine' }]]);
  grants.pop();
  const before = store.getMemos(householdId);
  expect(before).toEqual({ tx: 'mine' });
  await request(app).post('/api/v1/finance/memos/tx').send({ memo: 'edit' }).expect(403);
  expect(store.getMemos(householdId)).toEqual(before);
  expect(store.getMemos('primary')).toEqual({ tx: 'primary original' });
  expect(overview.mock.calls).toEqual([[householdId], [householdId]]);
  expect(saveMemo).toHaveBeenCalledOnce();

  householdId = member.householdId = identity.householdId = 'primary';
  await request(app).get('/api/v1/cost/DASHBOARD/').query({ household: householdId }).expect(200, { total: 123 });
  await request(app).head('/api/v1/cost/dashboard').query({ household: householdId }).expect(200);
  grants.pop();
  await request(app).get('/api/v1/cost/dashboard').expect(403);
  await request(app).head('/api/v1/cost/dashboard').expect(403);
  expect(dashboard).toHaveBeenCalledTimes(2);
  await request(app).get('/api/v1/finance/view').expect(503);
  await request(app).get('/api/v1/ledger/data').expect(503);
});

import { readFileSync } from 'node:fs';
import { browserRoutesFromSource } from '../../../../frontend/scripts/browser-route-inventory.mjs';
import { inspectBuiltBrowserSurfaces, createBrowserSurfaceCatalog } from '#composition/access/browserSurfaceInventory.mjs';

it('classifies direct links, setup, invitation and development routes from the actual browser', () => {
  const main = readFileSync('frontend/src/main.jsx', 'utf8');
  const generated = readFileSync('frontend/src/composition/generated/Routes.jsx', 'utf8');
  const manifest = browserRoutesFromSource(main, 'frontend/src/main.jsx');
  expect(manifest.opaque).toEqual([]);
  const { classifications } = inspectBuiltBrowserSurfaces(manifest, createBrowserSurfaceCatalog());
  expect(classifications).toMatchObject({ '/setup': 'setup-only', '/invite/:token': 'public',
    '/library': 'personal', '/library/*': 'personal', '/media': 'personal',
    '/instruct': 'instruct', '/school/teacher/*': 'instruct', '/school/teacher-next/*': 'instruct',
    '/admin/*': 'admin', '/budget': 'finance-household', '/finances': 'finance-household',
    '/settings/sessions': 'personal-settings', '/filter-poc': 'development-only', '*': 'unavailable' });
  expect(Object.values(classifications)).not.toContain('unknown');
  expect(main).toContain("from './composition/generated/Routes.jsx'");
  expect(generated).toContain('path="/admin/*" element={<AuthGate app="admin">');
  expect(generated.match(/<AuthGate app="instruct" scopedOnly/g)).toHaveLength(5);
  expect(generated.match(/<AuthGate app="finance"/g)).toHaveLength(2);
});
