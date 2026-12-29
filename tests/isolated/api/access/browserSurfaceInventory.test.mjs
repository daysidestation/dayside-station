import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadContractManifests } from '#system/config/apiContractLoader.mjs';
import { compileContracts } from '#composition/access/contractCatalog.mjs';
import { checkSurfaceCoverage } from '#composition/access/surfaceCatalog.mjs';
import { iamContracts, nativePilotContract } from '#composition/access/policyAdministration.mjs';
import { inspectBuiltBrowserSurfaces, createBrowserSurfaceCatalog } from '#composition/access/browserSurfaceInventory.mjs';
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
  const foundation = createBrowserSurfaceCatalog();
  const installed = inspectBuiltBrowserSurfaces(manifest, foundation);
  expect(installed.classifications['/']).toBe('public');
  for (const path of ['/screen', '/screen/:screenId/*', '/screens', '/screens/:screenId/*']) {
    expect(installed.classifications[path]).toBe('shared');
  }
  expect(installed.mounted.map(row => row.operation).sort()).toEqual(
    foundation.surfaces().filter(row => row.channel === 'spa').map(row => row.operation).sort(),
  );
  for (const row of installed.mounted) {
    const entry = foundation.surface(row);
    expect(foundation.projection(entry.action, entry.projectionId)).toBeTruthy();
  }
  const main = readFileSync('frontend/src/main.jsx', 'utf8');
  expect(main).toContain('const developmentRoute = element => import.meta.env.DEV ? element : <Blank />');
  expect(main).toContain('<Route path="*" element={<NotFound />} />');
  expect(installed.opaque).toEqual([]);
  const guarded = installed.mounted.filter(row => row.operation.startsWith('/admin/') || ['nested:/admin/*', '/budget', '/finances'].includes(row.operation));
  expect(guarded.every(row => row.surfaceId === (row.operation.includes('/admin/') ? 'admin' : 'finance-household'))).toBe(true);
  expect(new Set(guarded.map(row => row.operation)).size).toBe(guarded.length);
  const catalog = { surfaces: () => [{ channel: 'spa', operation: '/budget', surfaceId: 'finance-household' }] };
  const report = inspectBuiltBrowserSurfaces(manifest, catalog);
  expect(report.mounted.map(row => row.operation)).toContain('/admin/content/agendas/:seriesId/weeks/:weekOf');
  expect(report.opaque).toEqual([]);
  expect(report.mounted).toContainEqual(expect.objectContaining({ channel: 'spa', operation: '/budget', surfaceId: 'finance-household' }));
  expect(report.mounted).toContainEqual(expect.objectContaining({ channel: 'spa', operation: '/finances', surfaceId: 'unattributed-spa' }));
  expect(report.mounted.some(row => row.operation.startsWith('screen-app:'))).toBe(true);
  expect(report.mounted.some(row => row.operation.startsWith('/admin/') && row.operation !== '/admin/*')).toBe(true);
  expect(inspectBuiltBrowserSurfaces(null, catalog).opaque).toHaveLength(1);
  expect(inspectBuiltBrowserSurfaces({ ...manifest, nested: [] }, catalog).opaque).toHaveLength(1);
});

it('blocks a release whose shipped pages include one that nobody declared', () => {
  const plugin = browserRouteInventoryPlugin({
    sourceFile: resolve('frontend/src/main.jsx'),
    applicationRegistry: resolve('frontend/src/lib/appRegistry.js'),
    nested: [{ parent: '/admin/*', sourceFile: resolve('frontend/src/Apps/AdminApp.jsx') }],
  });
  const emitFile = vi.fn();
  plugin.generateBundle.call({ emitFile });
  const shipped = JSON.parse(emitFile.mock.calls[0][0].source);
  const catalog = createBrowserSurfaceCatalog();
  const unclassified = manifest => checkSurfaceCoverage({ catalog, ...inspectBuiltBrowserSurfaces(manifest, catalog) })
    .unclassified.map(row => row.operation);
  // Every declared page passes, so the one added below is the only reason to stop.
  expect(shipped.routes.map(row => row.path)).toContain('/budget');
  expect(unclassified(shipped)).toEqual([]);
  for (const [path, render] of [
    ['/', 'SetupCheck>UnknownWrapper'],
    ['/', 'SetupCheck>ScreenRoute'],
    ['/screen', 'SetupCheck>StationEntry'],
  ]) {
    const routes = shipped.routes.map(row => row.path === path ? { ...row, render } : row);
    expect(unclassified({ ...shipped, routes })).toEqual([path]);
  }
  const budget = shipped.routes.find(row => row.path === '/budget');
  expect(unclassified({ ...shipped, routes: [...shipped.routes, { ...budget, path: '/nobody-declared-this' }] }))
    .toEqual(['/nobody-declared-this']);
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

it('keeps the protected household access section classified after contract compilation', () => {
  const catalog = createFoundationActionCatalog();
  // Registered operations need a captured mount, which this browser check does not have.
  const manifests = loadContractManifests(iamContracts.owners).map(nativePilotContract);
  const rows = manifests.flatMap(manifest => manifest.operations.map(row => ({ ...row, observed: true })));
  rows.push({ ...catalog.surface({ channel: 'spa', surfaceId: 'admin', operation: '/admin/*' }), observed: true });
  const result = compileContracts({ catalog, manifests, rows, resolvers: iamContracts.resolvers });
  expect(result.issues).toEqual([]);
  const route = { surfaceId: 'admin', channel: 'spa', operation: '/admin/household/access/:section' };
  const operation = catalog.contractOperation(route);
  expect(operation).toMatchObject({ action: 'admin.enter', access: 'protected', operationId: 'iam.access.section' });
  expect(catalog.action(operation.action)).toMatchObject({ authority: 'admin', callerKinds: ['account'], proof: ['session'] });
  expect(catalog.contractOperation({ ...route, operation: '/admin/household/nfc' })).toMatchObject({
    action: 'admin.enter', access: 'protected', operationId: 'iam.household.nfc.page',
  });
  const explorer = { surfaceId: 'admin', channel: 'spa', operation: '/admin/developer/api-explorer' };
  expect(catalog.contractOperation(explorer)).toMatchObject({ action: 'explorer.view', access: 'protected', operationId: 'explorer.page' });
  const plugin = browserRouteInventoryPlugin({
    sourceFile: resolve('frontend/src/main.jsx'),
    applicationRegistry: resolve('frontend/src/lib/appRegistry.js'),
    nested: [{ parent: '/admin/*', sourceFile: resolve('frontend/src/Apps/AdminApp.jsx') }],
  });
  const emitFile = vi.fn();
  plugin.generateBundle.call({ emitFile });
  const manifest = JSON.parse(emitFile.mock.calls[0][0].source);
  expect(inspectBuiltBrowserSurfaces(manifest, catalog).mounted).toContainEqual(expect.objectContaining(route));
  expect(inspectBuiltBrowserSurfaces(manifest, catalog).mounted).toContainEqual(expect.objectContaining(explorer));
  expect(manifest.routes.find(row => row.path === '/admin/*')).toEqual({
    path: '/admin/*',
    developmentOnly: false,
    render: 'SetupCheck>AuthGate:admin:scopedOnly=false:legacy=default:AdminApp',
  });
});
