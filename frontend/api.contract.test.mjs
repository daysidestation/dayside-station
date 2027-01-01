import express from 'express';
import request from 'supertest';
import { createAuthorization } from '../__capabilities/authorization/server/public.mjs';
import { AccessService } from '../__backend/src/3_applications/auth/AccessService.mjs';
import { sensitiveBrowserAccess } from '../__backend/src/4_api/middleware/sensitiveBrowserAccess.mjs';
import { browserAccess } from '../__backend/src/5_composition/access/browserSurfaceInventory.mjs';
import { dispatchContract } from '../__backend/src/5_composition/access/contractDispatch.mjs';
import { foundationGrants } from '../__backend/src/3_applications/auth/ActionCatalog.mjs';
import { observeOutcome } from '../tests/_lib/api-contract/observeOutcome.mjs';
import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { loadContractManifests } from '../__backend/src/0_system/config/apiContractLoader.mjs';
import { browserRouteInventoryPlugin, browserRouteSources, buildBrowserRouteInventory } from './scripts/browser-route-inventory.mjs';
import { inspectBuiltBrowserSurfaces, createBrowserSurfaceCatalog } from '../__backend/src/5_composition/access/browserSurfaceInventory.mjs';
import { inventory } from '../__backend/src/5_composition/access/operationInventory.mjs';
import { compileContracts } from '../__backend/src/5_composition/access/contractCatalog.mjs';
import { browserEntryResolvers } from '../__backend/src/5_composition/access/browserEntryContract.mjs';
import { iamContracts, nativePilotContract } from '../__backend/src/5_composition/access/policyAdministration.mjs';

const { sourceFile: shell, applicationRegistry, nested } = browserRouteSources;
const generated = resolve('frontend/src/composition/generated/Routes.jsx');
const launches = resolve('frontend/src/composition/generated/launches.mjs');

export function builtManifest() {
  let manifest;
  browserRouteInventoryPlugin().generateBundle.call({ emitFile: asset => { manifest = JSON.parse(asset.source); } });
  return manifest;
}

function suppliedInventory(file, edit) {
  const files = [shell, applicationRegistry, nested[0].sourceFile, generated, launches];
  const inputs = new Map(files.map(path => [path, readFileSync(path, 'utf8')]));
  if (edit) {
    const original = inputs.get(file);
    const changed = edit(original);
    expect(changed).not.toEqual(original);
    inputs.set(file, changed);
  } else if (file) inputs.delete(file);
  return buildBrowserRouteInventory(browserRouteSources, path => inputs.get(path));
}

it('reads the same inventory as the Vite asset from supplied sources', () => {
  expect(suppliedInventory()).toEqual(builtManifest());
});

it.for([generated, launches])('rejects an omitted supplied fragment %s even when it exists locally', file => {
  expect(() => suppliedInventory(file)).toThrow(file);
});

it('declares the public Station shell and the five protected shared screen entries', () => {
  const [browser] = loadContractManifests(['frontend']);
  const root = browser.operations.find(row => row.operation === '/');
  expect(root).toMatchObject({
    operationId: 'browser.root', action: 'browser.public.view', access: 'public', surfaceId: 'public',
    browserEntry: { render: 'SetupCheck>StationEntry', resourceType: 'app', scope: 'system', proof: ['open'] },
  });
  for (const [operation, operationId] of [
    ['/content/*', 'browser.content.splat'],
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
  expect(operations).toHaveLength(179);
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
  expect(rows.filter(row => row.channel === 'spa' && row.observed)).toHaveLength(179);
});

function compileBrowser(manifest = builtManifest(), edit = () => {}, beforeInstall = () => {}, absent = 'report') {
  const catalog = createBrowserSurfaceCatalog();
  const [browser, iam] = loadContractManifests(['frontend', ...iamContracts.owners]);
  const manifests = [browser, nativePilotContract(iam)];
  const [backend] = loadContractManifests(['__backend']);
  manifests.push({ version: 1, owner: backend.owner, permissions: backend.permissions.filter(row => row.id === 'access.sessions.self'), operations: [] });
  edit(manifests[0], manifests[1]);
  const mounts = inspectBuiltBrowserSurfaces(manifest, catalog);
  const rows = inventory({ mounted: mounts.mounted, registrations: catalog.inventory() }).rows;
  rows.push(...manifests[1].operations.filter(row => row.channel === 'http').map(row => ({ ...row, observed: true })));
  beforeInstall(catalog);
  const result = compileContracts({ catalog, manifests, rows, absent, resolvers: { ...iamContracts.resolvers, ...browserEntryResolvers } });
  return { catalog, result, mounts };
}

const iamPages = [
  ['/admin/household/access/:section', 'iam.access.section', 'admin.enter', 'LegacyAccessRoute>AccessSettings'],
  ['/admin/household/nfc', 'iam.household.nfc.page', 'admin.enter', 'NfcTags'],
  ['/admin/developer/api-explorer', 'explorer.page', 'explorer.view', 'LegacyAccessRoute>ApiExplorer'],
];

it('binds each IAM page to its own renderer, Admin parent and action', () => {
  const { result, mounts } = compileBrowser();
  expect(result.issues).toEqual([]);
  for (const [operation, operationId, action, render] of iamPages) {
    expect(result.operations.find(row => row.operation === operation)).toMatchObject({
      owner: '__capabilities/iam', operationId, action, access: 'protected', surfaceId: 'admin', channel: 'spa',
      browserEntry: { render, resourceType: 'app', scope: 'household', proof: ['session'] },
    });
    expect(mounts.mounted.find(row => row.operation === operation)).toMatchObject({
      surfaceId: 'admin', browserRender: render, browserParent: '/admin/*', developmentOnly: false,
    });
  }
});

it('distinguishes a mounted IAM page with the wrong renderer from an absent page when installing', () => {
  const manifest = builtManifest();
  const admin = manifest.nested.find(group => group.parent === '/admin/*');
  const install = manifest => compileBrowser(manifest, undefined, undefined, 'skip').result;
  const routes = admin.routes;
  admin.routes = routes.filter(row => !iamPages.some(([path]) => path === '/admin/' + row.path));
  expect(install(manifest).issues).toEqual([]);
  admin.routes = routes;
  for (const [operation] of iamPages) {
    const route = admin.routes.find(row => row.path === operation.slice('/admin/'.length));
    route.render = 'UnknownPage';
    expect(install(manifest).issues).toContainEqual(expect.objectContaining({ code: 'invalid_browser_entry', operation }));
  }
});

it('keeps Explorer behind the legacy Admin gate before IAM contracts are installed', () => {
  const catalog = createBrowserSurfaceCatalog();
  const operation = '/admin/developer/api-explorer';
  expect(catalog.surface({ channel: 'spa', surfaceId: 'admin', operation })).toMatchObject({ action: 'admin.enter' });
  expect(inspectBuiltBrowserSurfaces(builtManifest(), catalog).classifications[operation]).toBe('admin');
});

it.for(iamPages)('rejects altered renderers, parent, action and identity for %s', ([operation, id, action]) => {
  const baseline = builtManifest();
  const other = iamPages.find(([, otherId]) => otherId !== id && otherId !== 'iam.household.nfc.page');
  for (const change of [row => { row.render = other[3]; }, row => { delete row.render; }]) {
    const manifest = structuredClone(baseline);
    const admin = manifest.nested.find(group => group.parent === '/admin/*');
    change(admin.routes.find(row => row.path === operation.slice('/admin/'.length)));
    const { result, mounts } = compileBrowser(manifest);
    expect(mounts.classifications[operation]).toBe('unknown');
    expect(result.issues).toContainEqual(expect.objectContaining({ code: 'unobserved_operation', operation }));
  }
  const wrongParent = structuredClone(baseline);
  wrongParent.routes.find(row => row.path === '/admin/*').render = 'SetupCheck>PhoneServiceAuth';
  expect(compileBrowser(wrongParent).result.issues).toContainEqual(expect.objectContaining({ code: 'unobserved_operation', operation }));

  for (const change of [
    row => { delete row.browserEntry; },
    row => { row.browserEntry.render = other[3]; },
    row => { row.action = action === 'admin.enter' ? 'explorer.view' : 'admin.enter'; },
    (row, sibling) => { [row.operationId, sibling.operationId] = [sibling.operationId, row.operationId]; },
  ]) {
    const { result } = compileBrowser(baseline, (_, iam) => {
      const page = path => iam.operations.find(row => row.operation === path);
      change(page(operation), page(other[0]));
    });
    expect(result.issues).toContainEqual(expect.objectContaining({ code: 'invalid_browser_entry', operation }));
  }
});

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
  expect(result.operations.filter(row => row.channel === 'spa')).toHaveLength(179);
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

it('checks the shared screen grant for the standalone content window', async () => {
  const id = 'browser.content.splat';
  const { catalog, result, mounts } = compileBrowser();
  expect(result.issues).toEqual([]);
  const page = result.operations.find(row => row.operationId === id);
  expect(page).toMatchObject({
    owner: 'frontend', operation: '/content/*', surfaceId: 'shared', channel: 'spa',
    action: 'browser.shared.view', access: 'protected',
    browserEntry: { render: 'SetupCheck>ScreenRoute', resourceType: 'app', scope: 'household', proof: ['session', 'device'] },
  });
  expect(mounts.mounted.filter(row => row.operation === page.operation)).toEqual([
    expect.objectContaining({ surfaceId: 'shared', browserRender: page.browserEntry.render, developmentOnly: false }),
  ]);

  // The window is a verified app context in this fixture. A page grant cannot authorize a content API request.
  const householdId = 'fixture';
  const target = { type: page.browserEntry.resourceType, id: 'window', householdId };
  const grants = [{ id: 'fixture.window', action: page.action, scope: 'household', grantee: { kind: 'person', id: 'alice' }, effect: 'allow' }];
  const member = person => ({ active: true, householdId, personId: person, accountId: person, ageClass: 'adult', roles: ['member'], revision: 1 });
  const access = new AccessService({ catalog, clock: () => 1, policies: { read: () => ({ revision: 1, householdId, grants }) },
    memberships: { forAccount: (_household, account) => member(account), member: (_household, person) => member(person) } });

  for (const [scenario, who, effect, reason] of [
    ['positive', 'alice', 'allow', 'granted'],
    ['denied', 'bo', 'deny', 'forbidden'],
    ['invalid-context', null, 'deny', 'unauthenticated'],
  ]) {
    const identity = who ? { session: { id: 's' }, membership: member(who), actor: { kind: 'account', id: who },
      evidence: [{ kind: 'session', ref: 's', expiresAt: 100 }] } : { actor: { kind: 'anonymous', id: 'visitor' }, evidence: [] };
    const answer = await access.authorize({ householdId, surface: 'browser', ...identity }, page.action, target);
    expect(answer).toMatchObject({ effect, reason });
    observeOutcome(id, scenario, answer.effect);
  }
});

it('checks the shared screen grant for the gathering page and each live chess page', async () => {
  const { catalog, result, mounts } = compileBrowser();
  expect(result.issues).toEqual([]);
  const householdId = 'fixture';
  const member = person => ({ active: true, householdId, personId: person, accountId: person, ageClass: 'adult', roles: ['member'], revision: 1 });
  for (const [id, operation, render] of [
    ['browser.gathering.id', '/gathering/:id', 'SetupCheck>GatheringPage'],
    ['browser.chess.friends', '/chess/friends', 'SetupCheck>ChessFriends'],
    ['browser.chess.friends.gameId', '/chess/friends/:gameId', 'SetupCheck>ChessFriends'],
    ['browser.screen.app.chess.watch', 'screen-app:chess-watch', 'ScreenAppRegistry'],
  ]) {
    const page = result.operations.find(row => row.operationId === id);
    expect(page).toMatchObject({ owner: 'frontend', operation, surfaceId: 'shared', channel: 'spa',
      action: 'browser.shared.view', access: 'protected',
      browserEntry: { render, resourceType: 'app', scope: 'household', proof: ['session', 'device'] } });
    expect(mounts.mounted.filter(row => row.operation === operation)).toEqual([
      expect.objectContaining({ surfaceId: 'shared', browserRender: render }),
    ]);
    const grants = [{ id: 'fixture.chess', action: page.action, scope: 'household', grantee: { kind: 'person', id: 'alice' }, effect: 'allow' }];
    const access = new AccessService({ catalog, clock: () => 1, policies: { read: () => ({ revision: 1, householdId, grants }) },
      memberships: { forAccount: (_household, account) => member(account), member: (_household, person) => member(person) } });
    for (const [scenario, who, effect, reason] of [
      ['positive', 'alice', 'allow', 'granted'],
      ['denied', 'bo', 'deny', 'forbidden'],
      ['invalid-context', null, 'deny', 'unauthenticated'],
    ]) {
      const identity = who ? { session: { id: 's' }, membership: member(who), actor: { kind: 'account', id: who },
        evidence: [{ kind: 'session', ref: 's', expiresAt: 100 }] } : { actor: { kind: 'anonymous', id: 'visitor' }, evidence: [] };
      const answer = await access.authorize({ householdId, surface: 'browser', ...identity }, page.action,
        { type: 'app', id: 'chess', householdId });
      expect(answer, id + ' ' + scenario).toMatchObject({ effect, reason });
      observeOutcome(id, scenario, answer.effect);
    }
  }
});

it('opens the page of one note only for the person whose notes they are', async () => {
  const id = 'browser.notes.note';
  // Each may open pages of their own.
  const grants = ['alice', 'bo'].map(person => ({ id: 'fixture.' + person, action: 'browser.personal.view', scope: 'person', grantee: { kind: 'person', id: person }, effect: 'allow' }));
  const member = person => ({ active: true, householdId: 'fixture', personId: person, accountId: person, ageClass: 'adult', roles: ['member'], revision: 1 });
  const { catalog, result } = compileBrowser();
  const page = result.operations.find(row => row.operationId === id);
  expect(page).toMatchObject({ operation: '/notes/:note', action: 'browser.personal.view', surfaceId: 'personal' });
  const accessService = new AccessService({ catalog, clock: () => 1, policies: { read: () => ({ revision: 1, householdId: 'fixture', grants }) },
    memberships: { forAccount: (_household, account) => member(account), member: (_household, person) => member(person) } });
  const open = who => accessService.authorize({ surface: 'browser', householdId: 'fixture', ...(who ? { session: { id: 's' }, membership: member(who), actor: { kind: 'account', id: who },
    evidence: [{ kind: 'session', ref: 's', expiresAt: 100 }] } : { actor: { kind: 'anonymous', id: 'visitor' }, evidence: [] }) }, page.action, { type: 'person', id: 'alice', householdId: 'fixture', ownerId: 'alice' });
  const answers = [await open('alice'), await open('bo'), await open(null)];
  observeOutcome(id, 'positive', answers[0].effect);
  observeOutcome(id, 'denied', answers[1].effect);
  observeOutcome(id, 'invalid-context', answers[2].effect);
  expect(answers.map(({ effect, reason }) => [effect, reason])).toEqual([['allow', 'granted'], ['deny', 'forbidden'], ['deny', 'unauthenticated']]);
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

it.for([
  ["import { Route as PageRoute } from 'react-router-dom';", 'PageRoute'],
  ["import * as Router from 'react-router-dom';", 'Router.Route'],
])('includes or rejects an extra route introduced through %s', ([routerImport, tag]) => {
  const { routes, opaque } = suppliedInventory(shell, text => routerImport + '\n' + text.replace('<Routes>\n', `<Routes>
    <${tag} path="/extra" element={<SetupPage />} />\n`));
  expect(opaque.length > 0 || routes.some(route => route.path === '/extra')).toBe(true);
});

it.for([
  ['substituted import', text => text.replace('../../modules/Auth/PhoneServiceAuth.jsx', '../../modules/Auth/SetupPage.jsx')],
  ['shadowed binding', text => text.replace('StationEntry}', 'StationEntry, PhoneServiceAuth}')],
])('rejects a %s for the PhoneServiceAuth wrapper on /study', ([, edit]) => {
  const { routes, opaque } = suppliedInventory(generated, edit);
  const study = routes.find(route => route.path === '/study');
  expect(opaque.length > 0 || study?.render !== 'SetupCheck>PhoneServiceAuth').toBe(true);
});

it.for([
  ['a different loader target', text => text.replace('../../Apps/AdminApp.jsx', '../../modules/Auth/SetupPage.jsx')],
  ['a shadowed AdminApp', text => text.replace('StationEntry}', 'StationEntry, AdminApp}')],
  ['a different lazy loader', text => text.replace(
    'import("../../Apps/AdminApp.jsx")', 'import("../../Apps/AdminApp.jsx").then(m => ({ default: m["Other"] }))')],
])('rejects %s for the nested Admin parent', ([, edit]) => {
  const { routes, opaque } = suppliedInventory(generated, edit);
  const parent = routes.find(route => route.path === '/admin/*');
  expect(opaque.length > 0 || parent?.render !== 'SetupCheck>AuthGate:admin:scopedOnly=false:legacy=default:AdminApp').toBe(true);
});

it('rejects a substituted Instruct loader at the shell registration', () => {
  const { opaque } = suppliedInventory(shell, text => text.replace(
    "import('./composition/instruct.jsx'));", "import('./modules/Auth/SetupPage.jsx'));"));
  expect(opaque.length).toBeGreaterThan(0);
});

it('rejects actual source changes to scoped-only, legacy fallback and enclosing setup policy', () => {
  const editedRoutes = (edit, operation) => suppliedInventory(operation === '/budget' ? generated : shell, edit);
  function changed(edit, operation) {
    const manifest = editedRoutes(edit, operation);
    const { result, mounts } = compileBrowser(manifest);
    expect(mounts.classifications[operation] ?? 'unknown').toBe('unknown');
    expect(result.issues).toContainEqual(expect.objectContaining({ code: 'unobserved_operation', operation }));
  }
  const equivalent = editedRoutes(
    text => text.replace('app="settings" scopedOnly', 'app="settings" scopedOnly={true}'), '/settings/sessions');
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
  // It reads the whole shell once for each change, which a busy computer does slowly.
}, 90_000);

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
