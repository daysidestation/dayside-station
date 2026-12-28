// @vitest-environment node
import { expect, it } from 'vitest';
import express from 'express';
import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';
import { inventory } from '#composition/access/operationInventory.mjs';
import { policyForHttp } from '#composition/access/routerPolicies.mjs';
import createCostRouter from '#api/v1/routers/cost.mjs';
import { createFinanceRouter } from '../../../../__app_modules/money/finance/server/api/finance.mjs';

it('registers every mounted finance and cost operation with its full HTTP key', async () => {
  const catalog = createFoundationActionCatalog();
  const registered = catalog.surfaces()
    .filter(row => row.surfaceId === 'finance-household' && row.channel === 'http');
  const capture = await captureExpressAssembly({ Router: express.Router, catalog,
    assemble: () => express()
      .use('/api/v1/finance', createFinanceRouter({ financeService: {} }))
      .use('/api/v1/cost', createCostRouter({ costApiService: {} })),
  });
  expect(capture.opaque).toEqual([]);
  expect(registered).toHaveLength(45);
  expect(capture.mounted.map(row => row.operation).sort()).toEqual(registered.map(row => row.operation).sort());
  expect(capture.mounted.every(row => row.operation.startsWith(row.operation.split(' ')[0] + ' /api/v1/'))).toBe(true);
  expect(capture.mounted.every(row => !row.mountedOperation && row.surfaceId === 'finance-household')).toBe(true);
  const { rows, issues } = inventory(capture);
  expect(issues.filter(row => row.channel === 'http' && row.surfaceId === 'finance-household')).toEqual([]);
  const observed = rows.filter(row => row.observed && row.surfaceId === 'finance-household' && row.channel === 'http');
  expect(observed).toHaveLength(45);
  for (const row of observed) {
    const [method, path] = row.operation.split(' ');
    expect(row.action).toBe(catalog.surface(row).action);
    expect(policyForHttp(method, path)).toMatchObject({ id: row.action, delegated: true });
    expect(policyForHttp(method, path.slice('/api/v1'.length))).toBeNull();
  }
  expect(policyForHttp('GET', '/api/v1/finance/view')).toBeNull();
  expect(policyForHttp('GET', '/api/v1/finance/accounts/:accountId')).toBeNull();
  expect(policyForHttp('GET', '/api/v1/ledger/data')).toBeNull();
});

import { sensitiveBrowserAccess } from '#api/middleware/sensitiveBrowserAccess.mjs';

it('attests only an actual preceding financial handoff guard', async () => {
  const catalog = createFoundationActionCatalog();
  const scopedAuth = { catalog, authorization: () => ({}), routes: {} };
  const capture = async (order, alter = () => {}) => captureExpressAssembly({
    Router: express.Router, catalog,
    assemble() {
      const guard = sensitiveBrowserAccess({ scopedAuth, browserCutover: { surface: () => ({}) } });
      alter(guard);
      const app = express();
      const mountGuard = () => app.use('/api/v1', guard);
      const mountFinance = () => app.use('/api/v1/finance', createFinanceRouter({ financeService: {} }));
      if (order === 'before') { mountGuard(); mountFinance(); }
      else { mountFinance(); mountGuard(); }
      return app;
    },
  });
  const guarded = await capture('before');
  expect(guarded.mounted.filter(row => row.mountedBinding)).toHaveLength(33);
  for (const method of ['GET', 'HEAD', 'PUT']) {
    const operation = method + ' /api/v1/finance/dashboard-layout';
    const binding = guarded.mounted.find(row => row.operation === operation)?.mountedBinding;
    expect(binding).toMatchObject({
      operation, owner: 'finance', action: 'finance.full.read',
      ...(method === 'PUT'
        ? { kind: 'command', effectTarget: 'finance.dashboard-layout' }
        : { kind: 'data', projectionId: 'finance.dashboard-layout' }),
    });
  }
  const bare = await capture('after');
  expect(bare.mounted.some(row => row.mountedBinding)).toBe(false);
  const replaced = await capture('before', guard => {
    const route = guard.stack.find(layer => layer.route?.path === '/finance' && layer.route.methods.get);
    route.route.stack[0].handle = (_req, _res, next) => next();
  });
  expect(replaced.mounted.find(row => row.operation === 'GET /api/v1/finance').mountedBinding).toBeUndefined();
});
