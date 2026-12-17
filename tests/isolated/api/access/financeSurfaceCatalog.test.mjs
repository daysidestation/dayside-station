// @vitest-environment node
import { expect, it } from 'vitest';
import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { createFinanceRouter } from '../../../../__app_modules/money/finance/server/api/finance.mjs';

it('registers only finance GET and HEAD routes that exist in the finance router', () => {
  const catalog = createFoundationActionCatalog();
  const router = createFinanceRouter({ financeService: {} });
  const actual = new Set(router.stack.flatMap(layer => layer.route
    ? Object.keys(layer.route.methods).flatMap(method => ['GET', 'HEAD'].includes(method.toUpperCase())
      ? [`${method.toUpperCase()} /finance${layer.route.path === '/' ? '' : layer.route.path}`,
        ...(method.toUpperCase() === 'GET' ? [`HEAD /finance${layer.route.path === '/' ? '' : layer.route.path}`] : [])] : [])
    : []));
  const registered = catalog.surfaces()
    .filter(row => row.surfaceId === 'finance-household' && row.channel === 'http'
      && row.operation.split(' ')[1].startsWith('/finance')
      && ['GET', 'HEAD'].includes(row.operation.split(' ')[0]))
    .map(row => row.operation);

  expect(registered.length).toBeGreaterThan(0);
  expect(registered.filter(operation => !actual.has(operation))).toEqual([]);
  expect(registered).not.toContain('GET /finance/view');
  expect(registered).not.toContain('GET /finance/summary/categories/:categoryId');
  expect(registered).not.toContain('GET /finance/accounts/:accountId');
});
