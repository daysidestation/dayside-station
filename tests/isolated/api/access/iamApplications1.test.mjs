// @vitest-environment node
import { createAuthorization } from '../../../../__capabilities/authorization/server/public.mjs';
import { expect, it, vi } from 'vitest';
import request from 'supertest';
import express from 'express';
import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { sensitiveBrowserAccess } from '#api/middleware/sensitiveBrowserAccess.mjs';
import { createFinanceRouter } from '../../../../__app_modules/money/finance/server/api/finance.mjs';
import { browserAccess } from '#composition/access/browserSurfaceInventory.mjs';

it('Protect browser entry and APIs', async () => {
  const householdId = 'secondary';
  const catalog = createFoundationActionCatalog();
  const member = { active: true, householdId, personId: 'alice', accountId: 'alice', ageClass: 'adult', roles: ['member'], revision: 1 };
  const identity = { session: { id: 's' }, householdId, membership: member, actor: { kind: 'account', id: 'alice' },
    evidence: [{ kind: 'session', ref: 's', expiresAt: 100 }] };
  const grants = ['finance.enter', 'finance.overview.read', 'finance.accounts.read', 'finance.transaction.write', 'finance.memo.write'].map(action => ({
    id: action, action, scope: 'household', grantee: { kind: 'person', id: 'alice' }, effect: 'allow',
  }));
  const policies = { read: () => ({ revision: 4, grants, householdId }) };
  const accessService = new AccessService({ catalog, policies, clock: () => 1, memberships: { forAccount: () => member } });
  const scope = { policies, accessService };
  const { apps, revision } = await browserAccess(identity, scope);
  expect(revision).toBe(4);
  expect(apps).not.toContain('admin');
  expect(apps).toContain('finance');
  const overview = vi.fn(id => ({ id }));
  const saveMemo = vi.fn(() => ({ saved: true }));
  const updateTransaction = vi.fn();
  const app = express().use(express.json(), (req, res, next) => {
    Object.assign(req, { authIdentity: identity, householdId });
    next();
  }, sensitiveBrowserAccess({
    installationHousehold: 'primary',
    scopedAuth: { catalog, accessService, authorization: ports => createAuthorization({ catalog, accessService, ...ports }), routes: { enabledFor: () => true, isCurrent: () => true } },
    browserCutover: { surface: () => ({ enabledFor: () => true, captureAvailability: () => () => {} }) },
  }));
  app.use('/finance', createFinanceRouter({ financeService: { householdId: id => id || 'primary', overview, saveMemo, updateTransaction } }));
  await request(app).get('/finance').expect(200, { id: householdId });
  await request(app).get('/finance?household=primary').expect(403);
  await request(app).get('/admin/config').expect(403);
  await request(app).get('/finance/accounts?refresh=true').expect(403);
  await request(app).get('/automotive/vehicles').expect(403);
  await request(app).post('/finance/memos/tx').send({ household: 'primary', memo: 'edit' }).expect(403);
  await request(app).post('/finance/transactions/tx').send({ memo: 'provider edit' }).expect(403);
  expect(updateTransaction).not.toHaveBeenCalled();
  await request(app).post('/finance/memos/tx').send({ memo: 'mine' }).expect(200, { saved: true });
  expect(saveMemo.mock.calls).toEqual([[householdId, 'tx', { memo: 'mine' }]]);
  grants.pop();
  saveMemo.mockClear();
  await request(app).post('/finance/memos/tx').send({ memo: 'edit' }).expect(403);
  expect(overview.mock.calls).toEqual([[householdId]]);
  expect(saveMemo).not.toHaveBeenCalled();
});

import { readFileSync } from 'node:fs';
import { browserRoutesFromSource } from '../../../../frontend/scripts/browser-route-inventory.mjs';
import { inspectBuiltBrowserSurfaces } from '#composition/access/browserSurfaceInventory.mjs';

it('classifies direct links, setup, invitation and development routes from the actual browser', () => {
  const main = readFileSync('frontend/src/main.jsx', 'utf8');
  const manifest = browserRoutesFromSource(main);
  const { classifications } = inspectBuiltBrowserSurfaces(manifest, createFoundationActionCatalog());
  expect(classifications).toMatchObject({ '/setup': 'setup-only', '/invite/:token': 'public',
    '/admin/*': 'admin', '/budget': 'finance-household', '/finances': 'finance-household',
    '/settings/sessions': 'personal-settings', '/filter-poc': 'development-only', '*': 'unavailable' });
  expect(Object.values(classifications)).not.toContain('unknown');
  expect(main).toContain('path="/admin/*" element={<AuthGate app="admin">');
  expect(main.match(/<AuthGate app="finance"/g)).toHaveLength(2);
});
