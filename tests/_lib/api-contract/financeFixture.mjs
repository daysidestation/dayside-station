import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { browserRoutesFromSource } from '../../../frontend/scripts/browser-route-inventory.mjs';
import { inspectBuiltBrowserSurfaces } from '#composition/access/browserSurfaceInventory.mjs';
import express from 'express';
import { expect } from 'vitest';
import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { createAuthorization } from '../../../__capabilities/authorization/server/public.mjs';
import { sensitiveBrowserAccess } from '#api/middleware/sensitiveBrowserAccess.mjs';
import { permissionGate } from '#api/middleware/permissionGate.mjs';
import { createFinanceRouter } from '../../../__app_modules/money/finance/server/api/finance.mjs';
import { createFinanceApiRouter } from '../../../__app_modules/money/finance/server/composition/financeApi.mjs';
import createCostRouter from '#api/v1/routers/cost.mjs';
import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';
import { compileContracts } from '#composition/access/contractCatalog.mjs';
import { expandContractManifest } from '#composition/access/contractManifest.mjs';
import { loadContractManifests } from '#system/config/apiContractLoader.mjs';
import { inventory } from '#composition/access/operationInventory.mjs';
import { validateApiDocument, validateApiPayload } from '#composition/access/openApiValidation.mjs';

const backendRouter = createRequire(new URL('../../../__backend/package.json', import.meta.url))('express').Router;
export async function financeFixture({ dataService, owner = 'alice', household = 'fixture', financeService = {}, costApiService = {}, catalog = createFoundationActionCatalog(), strongSignIn } = {}) {
  const state = { enabled: true, current: true, authenticated: true, roles: ['legacy'], household };
  const member = { active: true, householdId: household, personId: owner, accountId: owner, ageClass: 'adult', roles: ['member'], revision: 1 };
  const identity = { session: { id: 's' }, householdId: household, membership: member, actor: { kind: 'account', id: owner },
    evidence: [{ kind: 'session', ref: 's', expiresAt: 100 }] };
  const grants = [...new Set(catalog.surfaces().filter(row => row.surfaceId === 'finance-household').map(row => row.action))]
    .map(action => ({ id: action, action, scope: 'household', grantee: { kind: 'person', id: owner }, effect: 'allow' }));
  const accessService = new AccessService({ catalog, strongSignIn, audit: () => 'receipt', clock: () => 1,
    memberships: { forAccount: () => member }, policies: { read: () => ({ revision: 4, grants, householdId: member.householdId }) } });
  const runtime = { catalog, accessService, authorization: ports => createAuthorization({ catalog, accessService, ...ports }),
    routes: { enabledFor: () => state.enabled, isCurrent: () => state.current } };
  const browserCutover = { surface: () => ({ enabledFor: () => state.enabled, captureAvailability: () => () => {}, revisionFor: () => 1 }) };
  const appRoutes = { finance: ['finance/*', 'cost/*'] };
  let guard;
  const capture = await captureExpressAssembly({ Router: backendRouter, catalog, policyRuntime: () => ({ runtime, primary: 'fixture', enforce: true }),
    assemble() {
      guard = sensitiveBrowserAccess({ appRoutes, installationHousehold: 'fixture', scopedAuth: runtime,
        browserCutover, sessionCurrent: () => state.current });
      return express().use(express.json(), (req, _res, next) => {
        req.householdId = state.household;
        if (state.authenticated) req.authIdentity = identity;
        // Legacy role admission is deliberately present to detect guard bypass.
        req.roles = state.roles;
        req.user = state.user;
        next();
      }).use('/api/v1', guard, permissionGate({ roles: { legacy: { apps: ['finance'] } }, appRoutes }))
        .use('/api/v1/finance', dataService
          ? createFinanceApiRouter({ dataService, financeServices: {}, logger: {} })
          : createFinanceRouter({ financeService, logger: {} }))
        .use('/api/v1/cost', createCostRouter({ costApiService }));
    },
  });
  const rows = inventory(capture).rows.filter(row => row.observed && row.surfaceId === 'finance-household');
  expect(rows).toHaveLength(45);
  expect(rows.every(row => row.mountedBinding && row.registeredBinding)).toBe(true);
  const manifests = loadContractManifests(['__app_modules/money/finance', '__backend']).map(raw => {
    const { declaration, errors } = expandContractManifest(raw);
    expect(errors).toEqual([]);
    return { ...declaration, permissions: declaration.permissions.filter(p => p.id.startsWith('finance.')),
      operations: declaration.operations.filter(op => op.surfaceId === 'finance-household') };
  });
  const browser = inspectBuiltBrowserSurfaces(browserRoutesFromSource(
    readFileSync(new URL('../../../frontend/src/main.jsx', import.meta.url), 'utf8')), catalog);
  const browserRows = inventory({ mounted: browser.mounted, registrations: catalog.inventory() }).rows
    .filter(row => row.observed && row.surfaceId === 'finance-household');
  const compiled = compileContracts({ catalog, manifests, rows: [...rows, ...browserRows] });
  expect(compiled.issues).toEqual([]);
  expect(compiled.operations).toHaveLength(45);
  expect(validateApiDocument(compiled.openApi)).toEqual([]);
  function validate(method, path, response, input) {
    const operation = compiled.openApi.paths[path][method];
    expect(operation).toBeDefined();
    if (input !== undefined) expect(validateApiPayload(operation.requestBody.content['application/json'].schema, input, compiled.openApi)).toEqual([]);
    if (method !== 'head' && response.status === 200) expect(validateApiPayload(
      operation.responses['200'].content['application/json'].schema, response.body, compiled.openApi)).toEqual([]);
  }
  return { app: capture.result, catalog, compiled, rows, manifests, grants, state, member, identity, guard, validate };
}
