import express from 'express';
import request from 'supertest';
import { createAuthorization } from '../__capabilities/authorization/server/public.mjs';
import { AccessService } from '../__backend/src/3_applications/auth/AccessService.mjs';
import { sensitiveBrowserAccess } from '../__backend/src/4_api/middleware/sensitiveBrowserAccess.mjs';
import { browserAccess } from '../__backend/src/5_composition/access/browserSurfaceInventory.mjs';
import { dispatchContract } from '../__backend/src/5_composition/access/contractDispatch.mjs';
import { foundationGrants } from '../__backend/src/3_applications/auth/ActionCatalog.mjs';
import { resolve } from 'node:path';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { loadContractManifests } from '../__backend/src/0_system/config/apiContractLoader.mjs';
import { browserRouteInventoryPlugin, browserRoutesFromSource } from './scripts/browser-route-inventory.mjs';
import { inspectBuiltBrowserSurfaces, createBrowserSurfaceCatalog } from '../__backend/src/5_composition/access/browserSurfaceInventory.mjs';
import { inventory } from '../__backend/src/5_composition/access/operationInventory.mjs';
import { compileContracts } from '../__backend/src/5_composition/access/contractCatalog.mjs';
import { browserEntryResolvers } from '../__backend/src/5_composition/access/browserEntryContract.mjs';
import { iamContracts, nativePilotContract } from '../__backend/src/5_composition/access/policyAdministration.mjs';

export function builtManifest() {
  let manifest;
  browserRouteInventoryPlugin({
    sourceFile: resolve('frontend/src/main.jsx'),
    applicationRegistry: resolve('frontend/src/lib/appRegistry.js'),
    nested: [{ parent: '/admin/*', sourceFile: resolve('frontend/src/Apps/AdminApp.jsx') }],
  }).generateBundle.call({ emitFile: asset => { manifest = JSON.parse(asset.source); } });
  return manifest;
}

it('declares the public Station shell and the four protected shared screen entries', () => {
  const [browser] = loadContractManifests(['frontend']);
  const root = browser.operations.find(row => row.operation === '/');
  expect(root).toMatchObject({
    operationId: 'browser.root', action: 'browser.public.view', access: 'public', surfaceId: 'public',
    browserEntry: { render: 'SetupCheck>StationEntry', resourceType: 'app', scope: 'system', proof: ['open'] },
  });
  for (const [operation, operationId] of [
    ['/screen', 'browser.screen'],
    ['/screen/:screenId/*', 'browser.screen.screenId.splat'],
    ['/screens', 'browser.screens'],
    ['/screens/:screenId/*', 'browser.screens.screenId.splat'],
  ]) {
    expect(browser.operations.find(row => row.operation === operation)).toMatchObject({
      operationId, action: 'browser.shared.view', access: 'protected', surfaceId: 'shared',
      browserEntry: { render: 'SetupCheck>ScreenRoute', resourceType: 'app', scope: 'household', proof: ['session', 'device'] },
    });
  }
});

it('declares every built SPA entry once, including the three existing IAM pages', () => {
  const catalog = createBrowserSurfaceCatalog();
  const manifests = loadContractManifests(['frontend', ...iamContracts.owners]);
  const report = inspectBuiltBrowserSurfaces(builtManifest(), catalog);
  expect(report.opaque).toEqual([]);
  const operations = manifests.flatMap(manifest => manifest.operations.filter(row => row.channel === 'spa'));
  expect(operations).toHaveLength(169);
  expect(operations.find(row => row.operation === '/instruct')).toMatchObject({
    operationId: 'browser.instruct', action: 'instruct.enter', access: 'protected', surfaceId: 'instruct',
    browserEntry: { render: 'SetupCheck>AuthGate:instruct:scopedOnly=true:legacy=default:InstructApp', proof: ['session'] },
  });
  expect(operations.find(row => row.operation === '/admin/economy/gems')).toMatchObject({
    operationId: 'browser.admin.economy.gems', action: 'admin.enter', access: 'protected', surfaceId: 'admin',
    browserEntry: { render: 'EconomyGems', resourceType: 'app', scope: 'household', proof: ['session'] },
  });
  expect(operations.find(row => row.operation === '/study')).toMatchObject({
    operationId: 'browser.study', action: 'browser.personal.view', access: 'protected', surfaceId: 'personal',
    browserEntry: { render: 'SetupCheck>PhoneServiceAuth', resourceType: 'person', scope: 'person', proof: ['session'] },
  });
  expect(operations.map(row => row.operation).sort()).toEqual(report.mounted.map(row => row.operation).sort());
  expect(report.mounted.every(row => row.surfaceId !== 'unattributed-spa')).toBe(true);
  const rows = inventory({ mounted: report.mounted, registrations: catalog.inventory() }).rows;
  expect(rows.filter(row => row.channel === 'spa' && row.observed)).toHaveLength(169);
});

function compileBrowser(manifest = builtManifest(), edit = () => {}, beforeInstall = () => {}) {
  const catalog = createBrowserSurfaceCatalog();
  const [browser, iam] = loadContractManifests(['frontend', ...iamContracts.owners]);
  const manifests = [browser, nativePilotContract(iam)];
  const [backend] = loadContractManifests(['__backend']);
  manifests.push({ version: 1, owner: backend.owner, permissions: backend.permissions.filter(row => row.id === 'access.sessions.self'), operations: [] });
  edit(manifests[0]);
  const mounts = inspectBuiltBrowserSurfaces(manifest, catalog);
  const rows = inventory({ mounted: mounts.mounted, registrations: catalog.inventory() }).rows;
  rows.push(...manifests[1].operations.filter(row => row.channel === 'http').map(row => ({ ...row, observed: true })));
  beforeInstall(catalog);
  const result = compileContracts({ catalog, manifests, rows, resolvers: { ...iamContracts.resolvers, ...browserEntryResolvers } });
  return { catalog, result, mounts };
}

it('mounts Showtime and Actions once with their own entry checks and session proofs', () => {
  const { result, mounts } = compileBrowser();
  const entries = result.operations.filter(row => row.channel === 'spa');
  for (const [id, path] of [['browser.showtime', '/showtime'], ['browser.admin.access.actions', '/admin/access/actions']]) {
    expect(entries.filter(row => row.operationId === id).map(row => row.operation)).toEqual([path]);
    expect(mounts.mounted.filter(row => row.operation === path)).toHaveLength(1);
  }
  expect(mounts.mounted.find(row => row.operation === '/showtime')).toMatchObject({
    surfaceId: 'personal', browserRender: 'SetupCheck>PhoneServiceAuth', developmentOnly: false,
  });
  expect(entries.find(row => row.operation === '/showtime')).toMatchObject({
    operationId: 'browser.showtime', action: 'browser.personal.view', access: 'protected', surfaceId: 'personal',
    browserEntry: { render: 'SetupCheck>PhoneServiceAuth', resourceType: 'person', scope: 'person', proof: ['session'] },
  });
  expect(mounts.mounted.find(row => row.operation === '/admin/access/actions')).toMatchObject({
    surfaceId: 'admin', browserRender: 'ActionsPage', browserParent: '/admin/*', developmentOnly: false,
  });
  expect(result.operations.find(row => row.operation === '/admin/access/actions')).toMatchObject({
    operationId: 'browser.admin.access.actions', action: 'admin.enter', access: 'protected', surfaceId: 'admin',
    permissionRef: { owner: '__capabilities/iam', action: 'admin.enter' },
    browserEntry: { render: 'ActionsPage', resourceType: 'app', scope: 'household', proof: ['session'] },
  });
});

it('compiles browser entry declarations and retains only the real admin and finance registrations', () => {
  const { catalog, result } = compileBrowser();
  expect(result.issues).toEqual([]);
  expect(result.operations.filter(row => row.channel === 'spa')).toHaveLength(169);
  expect(result.permissions.filter(row => row.id === 'access.sessions.self')).toEqual([
    expect.objectContaining({ owner: '__backend', browserEntryOwners: ['frontend'], scope: 'person' }),
  ]);
  expect(result.operations.find(row => row.operation === '/settings/sessions')).toMatchObject({
    action: 'access.sessions.self', resolver: 'browser.sessions', permissionRef: { owner: '__backend', action: 'access.sessions.self' },
  });
  expect(catalog.surfaces().filter(row => row.channel === 'spa').map(row => row.operation).sort()).toEqual(['/admin/*', '/budget', '/finances']);
  expect(catalog.surface({ channel: 'spa', surfaceId: 'admin', operation: '/admin/*' })).toBe(
    catalog.registeredDispatchSurface({ channel: 'spa', surfaceId: 'admin', operation: '/admin/*' }));
});

it('refuses changed built routes and tampered entry proof, action, resource, or guard retention', () => {
  const manifest = builtManifest();
  manifest.routes.find(row => row.path === '/budget').render = 'FinanceApp';
  expect(compileBrowser(manifest).result.issues).toContainEqual(expect.objectContaining({ code: 'unobserved_operation', operation: '/budget' }));
  for (const edit of [
    row => { row.browserEntry.proof = ['open']; },
    row => { row.browserEntry.resourceType = 'person'; },
    row => { row.action = 'admin.enter'; },
    row => { delete row.browserEntry.retainRegistration; },
    row => { row.access = 'public'; },
  ]) {
    expect(compileBrowser(builtManifest(), declaration => edit(declaration.operations.find(row => row.operation === '/budget'))).result.issues)
      .toContainEqual(expect.objectContaining({ code: 'invalid_browser_entry', operation: '/budget' }));
  }
});

it('keeps the preinstalled admin guard live and requires independent finance/API authorization', async () => {
  let identity, member, app, accessService;
  const effects = vi.fn();
  const grants = [...foundationGrants(), { id: 'fixture.finance', action: 'finance.enter', scope: 'household',
    grantee: { kind: 'person', id: 'alice' }, effect: 'allow' }];
  const policies = { read: () => ({ revision: 1, householdId: 'fixture', grants }) };
  const { catalog, result } = compileBrowser(builtManifest(), () => {}, liveCatalog => {
    member = { active: true, householdId: 'fixture', personId: 'alice', accountId: 'account', ageClass: 'adult', roles: ['member'], revision: 1 };
    identity = { session: { id: 's' }, householdId: 'fixture', membership: member, actor: { kind: 'account', id: 'account' },
      evidence: [{ kind: 'session', ref: 's', expiresAt: 100 }] };
    accessService = new AccessService({ catalog: liveCatalog, memberships: { forAccount: () => member, member: () => member }, policies, clock: () => 1 });
    const guard = sensitiveBrowserAccess({
      scopedAuth: { catalog: liveCatalog, accessService,
        authorization: ports => createAuthorization({ catalog: liveCatalog, accessService, ...ports }),
        routes: { enabledFor: () => true, isCurrent: () => true } },
      browserCutover: { surface: () => ({ enabledFor: () => true, captureAvailability: () => () => {} }) },
    });
    app = express().use((req, _res, next) => {
      req.householdId = 'fixture';
      if (!req.get('signed-out')) req.authIdentity = identity;
      next();
    }, guard, (_req, res) => { effects(); res.sendStatus(200); });
  });
  expect(result.issues).toEqual([]);
  expect((await browserAccess(identity, { policies, accessService })).apps).toEqual(['finance', 'settings']);
  await request(app).get('/admin/content/lists').expect(403);
  await request(app).get('/admin/content/lists').set('signed-out', '1').expect(401);
  expect(effects).not.toHaveBeenCalled();
  member.roles = ['admin'];
  expect((await browserAccess(identity, { policies, accessService })).apps).toContain('admin');
  await request(app).get('/admin/content/lists').expect(200);
  grants.pop();
  // An administrator holds every household permission by rule; it is the member who needs the grant.
  member.roles = ['member'];
  expect((await browserAccess(identity, { policies, accessService })).apps).not.toContain('finance');
  await request(app).get('/admin/content/lists').expect(403);
  expect(effects).toHaveBeenCalledOnce();
  await expect(dispatchContract({ key: { channel: 'spa', surfaceId: 'admin', operation: '/admin/*' },
    catalog, ctx: identity, accessService, invoke: effects })).rejects.toMatchObject({ code: 'forbidden' });
  expect(effects).toHaveBeenCalledOnce();
});

it('rejects a protected route relabeled as a public entry even with copied render evidence', () => {
  const result = compileBrowser(builtManifest(), declaration => {
    const row = declaration.operations.find(row => row.operation === '/budget');
    row.surfaceId = 'public'; row.action = 'browser.public.view'; row.access = 'public';
    row.browserEntry.scope = 'system'; row.browserEntry.proof = ['open']; delete row.browserEntry.retainRegistration;
  }).result;
  expect(result.issues).toContainEqual(expect.objectContaining({ code: 'invalid_browser_entry', operation: '/budget' }));
});

it('detects removed, duplicate and new built entry selectors independently of declarations', () => {
  const removed = builtManifest();
  removed.routes = removed.routes.filter(row => row.path !== '/home');
  expect(compileBrowser(removed).result.issues).toContainEqual(expect.objectContaining({ code: 'unobserved_operation', operation: '/home' }));
  const duplicate = builtManifest();
  duplicate.routes.push({ ...duplicate.routes.find(row => row.path === '/home') });
  expect(compileBrowser(duplicate).result.issues).toContainEqual(expect.objectContaining({ code: 'duplicate', operation: '/home' }));
  const added = builtManifest();
  added.applications.ids.push('unknown-app');
  expect(compileBrowser(added).mounts.classifications['screen-app:unknown-app']).toBe('unknown');
  const bad = compileBrowser(builtManifest(), declaration => {
    delete declaration.operations.find(row => row.operation === '/budget').browserEntry;
  });
  expect(bad.result.issues).toContainEqual(expect.objectContaining({ code: 'invalid_browser_entry', operation: '/budget' }));
});

it('rejects actual source changes to scoped-only, legacy fallback and enclosing setup policy', () => {
  const sourceFile = resolve('frontend/src/main.jsx');
  const source = readFileSync(sourceFile, 'utf8');
  const file = resolve('frontend/src/composition/generated/Routes.jsx');
  const generated = existsSync(file) ? readFileSync(file, 'utf8') : '';
  function editedRoutes(edit, operation) {
    if (!generated.includes('<Route path="' + operation + '"')) {
      const edited = edit(source);
      expect(edited).not.toEqual(source);
      return browserRoutesFromSource(edited, sourceFile);
    }
    // Mutate the installed route's actual owner in an isolated frontend tree.
    const edited = edit(generated);
    expect(edited).not.toEqual(generated);
    const root = mkdtempSync(resolve(tmpdir(), 'browser-access-'));
    try {
      mkdirSync(resolve(root, 'frontend/src/composition/generated'), {recursive:true});
      writeFileSync(resolve(root, 'frontend/src/composition/generated/Routes.jsx'), edited);
      return browserRoutesFromSource(source, resolve(root, 'frontend/src/main.jsx'));
    } finally {
      rmSync(root, {recursive:true,force:true});
    }
  }
  function changed(edit, operation) {
    const manifest = { ...builtManifest(), ...editedRoutes(edit, operation) };
    const { result, mounts } = compileBrowser(manifest);
    expect(mounts.classifications[operation] ?? 'unknown').toBe('unknown');
    expect(result.issues).toContainEqual(expect.objectContaining({ code: 'unobserved_operation', operation }));
  }
  const equivalent = { ...builtManifest(), ...editedRoutes(
    text => text.replace('app="settings" scopedOnly', 'app="settings" scopedOnly={true}'), '/settings/sessions') };
  expect(compileBrowser(equivalent).result.issues).toEqual([]);
  for (const edit of [
    text => text.replace('app="settings" scopedOnly', 'app="settings"'),
    text => text.replace('app="settings" scopedOnly', 'app="settings" scopedOnly={false}'),
    text => text.replace('app="settings" scopedOnly', 'app="settings" scopedOnly={unknown}'),
    text => text.replace('app="settings" scopedOnly', 'app="settings" scopedOnly {...unknown}'),
    text => text.replace('app="settings" scopedOnly', 'app="settings" scopedOnly scopedOnly={false}'),
    text => text.replace('app="settings" scopedOnly', 'app="settings" scopedOnly children={<PersonalSessions />}'),
    text => text.replace('<Route path="/settings/sessions"', '<Route path="/settings/sessions" Component={PersonalSessions}'),
    text => text.replace('<Route path="/settings/sessions"', '<Route path="/settings/sessions" {...unknown}'),
    text => text.replace(/import AuthGate from '[^']+';/, "import AuthGate from './other.jsx';"),
  ]) changed(edit, '/settings/sessions');
  for (const edit of [
    text => text.replace(/<AuthGate app="finance" [^>]+>(.*?)<\/AuthGate>/, '$1'),
    text => text.replace('app="finance" LegacyBoundary={React.Fragment}', 'app="admin" LegacyBoundary={React.Fragment}'),
    text => text.replace('app="finance" LegacyBoundary={React.Fragment}', 'app="finance"'),
    text => text.replace('app="finance" LegacyBoundary={React.Fragment}', 'app="finance" LegacyBoundary={unknown}'),
    text => text.replace('app="finance" LegacyBoundary={React.Fragment}', 'app="finance" LegacyBoundary={React["Fragment"]}'),
    text => text.replace('app="finance" LegacyBoundary={React.Fragment}', 'app="finance" LegacyBoundary={React.Fragment} {...unknown}'),
  ]) changed(edit, '/budget');
  for (const edit of [
    text => text.replace('<SetupCheck fallback={<RouteBootSurface />}>', '<React.Fragment>').replace('</SetupCheck>', '</React.Fragment>'),
    text => text.replace('<SetupCheck fallback={<RouteBootSurface />}>', '<SetupCheck fallback={<RouteBootSurface />} {...unknown}>'),
    text => text.replace('<SetupCheck fallback={<RouteBootSurface />}>', '<SetupCheck fallback={<RouteBootSurface />} children={unknown}>'),
    text => text.replace('<SetupCheck fallback={<RouteBootSurface />}>', '<SetupCheck fallback={unknown}>'),
    text => text.replace("import { PublicAuthContext, SetupCheck } from './modules/Auth/PublicAuthContext.jsx';", "import { PublicAuthContext, SetupCheck } from './other.jsx';"),
    text => {
      const route = text.split('\n').find(line => line.includes('<Route path="/setup"'));
      return text.replace(route, '').replace('</SetupCheck>', '</SetupCheck><Routes>' + route + '</Routes>');
    },
  ]) changed(edit, '/setup');
});

it('restricts Instruct to verified primary household administrators even when admin entry is delegated', async () => {
  const identity = {
    householdId: 'home', actor: { kind: 'account', id: 'adult' }, session: { id: 'sid' },
    evidence: [{ kind: 'session', ref: 'sid', expiresAt: 100 }],
    membership: { householdId: 'home', accountId: 'adult', personId: 'person', active: true, ageClass: 'adult' },
  };
  const foundation = { policies: { read: () => ({ revision: 1 }) }, accessService: {
    authorize: async () => ({ effect: 'allow', policyRevision: 1 }),
  } };
  const apps = async (roles, householdId = 'home', now = 1) => (await browserAccess({
    ...identity, membership: { ...identity.membership, roles },
  }, foundation, { householdId, now })).apps;
  expect(await apps(['delegated'])).toContain('admin');
  expect(await apps(['delegated'])).not.toContain('instruct');
  expect(await apps(['admin'])).toContain('instruct');
  expect(await apps(['owner'])).toContain('instruct');
  expect(await apps(['owner'], 'other')).not.toContain('instruct');
  expect(await apps(['admin'], 'home', 100)).not.toContain('instruct');
});
