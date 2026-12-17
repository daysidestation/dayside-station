import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { readFileSync } from 'node:fs';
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
  const foundation = createFoundationActionCatalog();
  const installed = inspectBuiltBrowserSurfaces(manifest, foundation);
  expect(installed.mounted.map(row => row.operation).sort()).toEqual(
    foundation.surfaces().filter(row => row.channel === 'spa').map(row => row.operation).sort(),
  );
  for (const row of installed.mounted) {
    const entry = foundation.surface(row);
    expect(foundation.projection(entry.action, entry.projectionId)).toBeTruthy();
  }
  const main = readFileSync('frontend/src/main.jsx', 'utf8');
  expect(main).toContain('const developmentRoute = element => import.meta.env.DEV ? element : <Blank />');
  expect(main).toContain('<Route path="*" element={<Blank />} />');
  expect(installed.opaque).toEqual([]);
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

it('keeps new screen apps, development routes and changed production paths unresolved', () => {
  const manifest = {
    schema: 'dayside-browser-routes/v1', opaque: [], nested: [],
    routes: [{ path: '/dev/new', developmentOnly: true }, { path: '/filter-poc', developmentOnly: false }],
    applications: { ids: ['new-app'], opaque: [] },
  };
  const report = inspectBuiltBrowserSurfaces(manifest, createFoundationActionCatalog());
  expect(report.mounted.every(row => row.surfaceId === 'unattributed-spa')).toBe(true);
  expect(report.classifications['screen-app:new-app']).toBe('unknown');
});
