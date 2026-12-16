import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { resolve } from 'node:path';
import { inspectBuiltBrowserSurfaces } from '#composition/access/browserSurfaceInventory.mjs';
import { browserRouteInventoryPlugin } from '../../../../frontend/scripts/browser-route-inventory.mjs';

it('reports both Finance paths, nested Admin entries and screen apps from the shipped route sources', () => {
  const plugin = browserRouteInventoryPlugin({
    sourceFile: resolve('frontend/src/main.jsx'),
    applicationRegistry: resolve('frontend/src/lib/appRegistry.js'),
    nested: [{ parent: '/admin/*', sourceFile: resolve('frontend/src/Apps/AdminApp.jsx') }],
  });
  const emitFile = vi.fn();
  plugin.generateBundle.call({ emitFile });
  const manifest = JSON.parse(emitFile.mock.calls[0][0].source);
  const installed = inspectBuiltBrowserSurfaces(manifest, createFoundationActionCatalog());
  const guarded = installed.mounted.filter(row => row.operation.startsWith('/admin/') || ['nested:/admin/*', '/budget', '/finances'].includes(row.operation));
  expect(guarded.every(row => row.surfaceId === (row.operation.includes('/admin/') ? 'admin' : 'finance-household'))).toBe(true);
  expect(new Set(guarded.map(row => row.operation)).size).toBe(guarded.length);
  const catalog = { surfaces: () => [{ channel: 'spa', operation: '/budget', surfaceId: 'finance-household' }] };
  const report = inspectBuiltBrowserSurfaces(manifest, catalog);
  expect(report.mounted.map(row => row.operation)).toContain('/admin/content/agendas/:seriesId/weeks/:weekOf');
  expect(report.opaque).toEqual([]);
  expect(report.mounted).toContainEqual({ channel: 'spa', operation: '/budget', surfaceId: 'finance-household' });
  expect(report.mounted).toContainEqual({ channel: 'spa', operation: '/finances', surfaceId: 'unattributed-spa' });
  expect(report.mounted.some(row => row.operation.startsWith('screen-app:'))).toBe(true);
  expect(report.mounted.some(row => row.operation.startsWith('/admin/') && row.operation !== '/admin/*')).toBe(true);
  expect(inspectBuiltBrowserSurfaces(null, catalog).opaque).toHaveLength(1);
  expect(inspectBuiltBrowserSurfaces({ ...manifest, nested: [] }, catalog).opaque).toHaveLength(1);
});
