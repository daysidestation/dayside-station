// @vitest-environment node
// A release adds one ordinary action to a service by following the API
// playbook. Two households keep their saved policies across the upgrade. Every
// step below uses the real policy store, Admin and Explorer APIs and request guard.
import { afterEach, beforeEach, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import request from 'supertest';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import { ActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { createAccessGuard } from '#api/middleware/accessGuard.mjs';
import { createApiExplorerRouter } from '#api/v1/routers/apiExplorer.mjs';
import { createAuthorization } from '../../../../__capabilities/authorization/server/public.mjs';
import { createAdministration, describeRoles, mountAdministration, rolePermissions } from '../../../../__capabilities/iam/server/public.mjs';
import { createAccessFoundation } from './foundation.mjs';
import { captureExpressAssembly } from './httpSurfaceCapture.mjs';
import { inventory } from './operationInventory.mjs';
import { compileContracts } from './contractCatalog.mjs';

const account = { scope: 'household', callerKinds: ['account'], surfaces: ['browser'], proof: ['session'] };
const adminActions = ['admin.enter', 'grants.change'];
const explorerActions = ['explorer.view', 'explorer.simulate'];
const existingActions = [
  ...adminActions.map(id => ({ id, ...account, authority: 'admin' })),
  ...explorerActions.map(id => ({ id, ...account })),
];
const homes = ['home', 'other'];
// A person lives in one household, so each household has its own four people.
const people = {
  home: { ola: ['owner', 'admin'], ada: ['admin'], pat: ['member'], kim: ['member'] },
  other: { olive: ['owner', 'admin'], amir: ['admin'], paz: ['member'], kai: ['member'] },
};
const owners = { home: 'ola', other: 'olive' };
const names = { v1: ['read'], v2: ['read', 'start'] };
const effects = { read: 'read', start: 'execute' };
let root, configService, started;
// The service that gains the action. NFC is the real one that will.
let service = 'laundry';

/** Name the fault in the response, so a failed step explains itself. */
const explain = (error, _req, res, _next) => res.status(500).json({ error: error.stack });

/** Assemble the server as a restart would: everything comes from saved files. */
async function boot(version, extraPermissions = []) {
  const dataService = new DataService({ configService });
  const catalog = new ActionCatalog([
    ...existingActions,
    ...names[version].map(name => ({ id: `${service}.${name}`, ...account })),
  ]);
  const runtime = createAccessFoundation({ dataService, configService, catalog });
  const keys = names[version].map(name => ({ surfaceId: `http.${service}`, channel: 'http', variant: '',
    operation: `${name === 'read' ? 'GET' : 'POST'} /${service}/${name}` }));
  names[version].forEach((name, index) => {
    if (name === 'read') catalog.registerProjection({ id: `${service}.status`, action: `${service}.read`, audience: 'actor', permits: () => true });
    catalog.registerSurface({ ...keys[index], owner: service, action: `${service}.${name}`,
      ...(name === 'read' ? { kind: 'data', projectionId: `${service}.status` } : { kind: 'command', effectTarget: `${service}.machine` }) });
  });
  const guard = createAccessGuard({ catalog, accessService: runtime.accessService, modeFor: () => 'enforce',
    authorization: ports => createAuthorization({ catalog, accessService: runtime.accessService, ...ports }),
    resolveContext: req => req.identity ? { ...req.identity, surface: 'browser' } : null });
  const target = householdId => ({ type: 'router', id: 'washer', householdId });
  const resource = req => target(req.query.household ?? req.identity.householdId);
  const answer = (_req, res) => res.json({ running: started });
  const run = (_req, res) => { started += 1; res.json({ running: started }); };
  const identify = (req, _res, next) => {
    const [householdId, personId] = (req.get('X-Fixture-Account') ?? '').split('/');
    if (personId) {
      req.householdId = householdId;
      req.identity = req.authIdentity = { householdId, actor: { kind: 'account', id: `${householdId}.${personId}` },
        membership: runtime.directory.member(householdId, personId),
        session: { id: 'session', authMethod: 'passkey', proofAt: Date.now() },
        evidence: [{ kind: 'session', ref: 'session', expiresAt: Date.now() + 60000 }] };
    }
    next();
  };
  const capture = await captureExpressAssembly({ Router: express.Router, catalog,
    policyRuntime: () => ({ runtime: { catalog, accessService: runtime.accessService }, enforce: false }),
    assemble: () => {
      const app = express().use(identify);
      app.get(`/${service}/read`, guard.forSurface(keys[0], resource), answer);
      if (version === 'v2') app.post(`/${service}/start`, guard.forSurface(keys[1], resource, run));
      return app.use(explain);
    } });
  const manifest = { version: 1, owner: '__backend',
    permissions: names[version].map(name => ({ id: `${service}.${name}`, label: 'Fixture permission', serviceId: service, resourceType: 'router', ...account,
      resolver: 'registered.dispatch', effects: [effects[name]], defaultRoles: ['admin', 'owner'], sensitive: false })),
    operations: keys.map((key, index) => ({ ...key, action: `${service}.${names[version][index]}`, operationId: `${service}.${names[version][index]}`,
      access: 'protected', registeredDispatch: { owner: service,
        ...(index ? { kind: 'command', effectTarget: `${service}.machine` } : { kind: 'data', projectionId: `${service}.status` }) },
      http: { security: [{ session: [] }], responses: { 200: { description: 'OK' } } } })) };
  const rows = inventory(capture).rows.filter(row => row.operation.includes(`/${service}/`));
  expect(compileContracts({ catalog, manifests: [manifest], rows }).issues).toEqual([]);
  const permissions = () => [...rolePermissions(catalog), ...extraPermissions];
  const administration = createAdministration({ ...runtime, history: () => [], current: () => true, eligibleTargets: async () => [],
    householdWide: entry => entry.resourceType === 'router', permissions, services: () => [],
    actions: householdId => rolePermissions(catalog).map(entry => ({ ...catalog.action(entry.id), serviceId: entry.serviceId, effects: entry.effects,
      resource: target(householdId), editable: false })) });
  const admin = express().use(express.json(), identify);
  admin.use('/explorer', createApiExplorerRouter({ ...runtime, current: () => true, roleIds: () => [],
    resolveTarget: ctx => target(ctx.householdId) }));
  admin.use(mountAdministration(express.Router(), administration)).use(explain);
  const as = (who, home = 'home') => ({
    catalog: async () => (await request(admin).get('/explorer/catalog').set('X-Fixture-Account', `${home}/${who}`).expect(200)).body,
    simulate: (operationId, params = {}) => request(admin).post('/explorer/explain').set('X-Fixture-Account', `${home}/${who}`)
      .send({ operationId, variant: '', params }),
    review: (action, revision) => request(admin).post('/effective').set('X-Fixture-Account', `${home}/${who}`)
      .send({ action, subject: { kind: 'person', id: who }, resource: target(home), revision }),
    read: (query = '') => request(capture.result).get(`/${service}/read` + query).set('X-Fixture-Account', `${home}/${who}`),
    start: (query = '') => request(capture.result).post(`/${service}/start` + query).set('X-Fixture-Account', `${home}/${who}`),
  });
  const send = (path, home, body) => request(admin).post(path).set('X-Fixture-Account', `${home}/${owners[home]}`).send(body);
  async function change(candidate, home = 'home') {
    const revision = runtime.policies.read(home).revision;
    const prepared = await send('/preview', home, { candidate: { householdId: home, ...candidate }, revision });
    expect(prepared.status, JSON.stringify(prepared.body)).toBe(200);
    const saved = await send('/activate', home, { digest: prepared.body.digest, revision });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    return prepared.body;
  }
  return { runtime, permissions, as, change, anonymous: () => request(capture.result).post(`/${service}/start`),
    roleCatalog: async home => (await request(admin).get('/catalog').set('X-Fixture-Account', `${home}/${owners[home]}`).expect(200)).body,
    inspect: async home => (await request(admin).get('/').set('X-Fixture-Account', `${home}/${owners[home]}`).expect(200)).body };
}

const saveRole = (id, direct, selectors = [], parents = []) => ({ kind: 'saveRole', role: { id, name: id, direct, parents, selectors } });
const assign = (id, roleId, person) => ({ kind: 'assign', assignment: { id, roleId, subject: { kind: 'person', id: person }, resource: null } });

beforeEach(() => {
  started = 0;
  root = mkdtempSync(join(tmpdir(), 'dayside-new-action-'));
  configService = { getDataDir: () => root, getHouseholdPath: (path, id) => join(root, id, path),
    getAllHouseholdIds: () => homes, householdExists: id => homes.includes(id) };
  const dataService = new DataService({ configService });
  dataService.system.writeAtomic('auth/home-registry', { schema: 'dayside-homes/v1', revision: 1,
    homes: homes.map((householdId, index) => ({ householdId, primary: index === 0, personIds: Object.keys(people[householdId]) })) });
  const catalog = new ActionCatalog(existingActions);
  const runtime = createAccessFoundation({ dataService, configService, catalog });
  for (const householdId of homes) {
    runtime.memberships.write(householdId, { householdId, schema: 'household-memberships/v1', revision: 1,
      members: Object.entries(people[householdId]).map(([personId, roles]) => ({ householdId, personId, accountId: `${householdId}.${personId}`,
        storageKey: personId, ageClass: 'adult', active: true, revision: 1, roles })) });
    // Every signed-in participant can ask Explorer. The catalog must still
    // filter each operation by the caller's current grants.
    const grant = (action, role) => ({ id: role + '.' + action, action, scope: 'household',
      effect: 'allow', grantee: { kind: 'role', id: role } });
    runtime.policies.activate(householdId, 0, { roles: [], groups: [], grants: [
      ...adminActions.map(action => grant(action, 'admin')),
      ...explorerActions.flatMap(action => [grant(action, 'admin'), grant(action, 'member')]),
    ] });
  }
});
afterEach(() => { service = 'laundry'; });
afterEach(() => rmSync(root, { recursive: true, force: true }));

it('returns caller kinds and the exact built-in contributions to a custom role', async () => {
  const defaults = { scope: 'household', resourceType: 'router', effects: ['read'], sensitive: false, defaultRoles: ['admin', 'owner'] };
  const extra = [
    { ...defaults, id: 'admin.enter', serviceId: 'iam', resourceType: 'app', authority: 'admin', callerKinds: ['account'] },
    { ...defaults, id: 'school.curriculum.read', serviceId: 'school', callerKinds: ['account', 'device'] },
    { ...defaults, id: 'school.read', serviceId: 'school', callerKinds: ['account', 'device'], sensitive: true, defaultRoles: [] },
    { ...defaults, id: 'school.station-activity.write', serviceId: 'school', callerKinds: ['device'], effects: ['write', 'execute'], sensitive: true, defaultRoles: [] },
    { ...defaults, id: 'archive.sync', serviceId: 'archive', callerKinds: ['service'], defaultRoles: [] },
    { ...defaults, id: 'library.read', serviceId: 'library', callerKinds: ['account'], defaultRoles: ['member'] },
  ];
  const server = await boot('v2', extra);
  const catalog = await server.roleCatalog('home');
  const policy = await server.inspect('home');
  const permissions = server.permissions();
  expect(catalog.roleCatalogVersion).toBe(policy.roleCatalogVersion);
  expect(catalog.permissions.map(row => [row.id, row.callerKinds])).toEqual(permissions.map(row => [row.id, row.callerKinds]));

  const parents = ['admin', 'owner', 'member'];
  const roles = [
    { id: 'reader', name: 'Reader', direct: ['school.read'], parents: [] },
    { id: 'child', name: 'Child', direct: ['school.curriculum.read'], parents: [...parents, 'reader'] },
    { id: 'school', name: 'School', direct: [], parents: [], patterns: ['school.*'] },
    { id: 'all', name: 'All', direct: ['archive.sync', 'school.station-activity.write'], parents: [], patterns: ['*'] },
  ];
  const expanded = describeRoles({ householdId: 'home', roles }, permissions);
  const summary = id => expanded.find(row => row.id === id);
  const child = summary('child');
  for (const id of parents) {
    const saved = policy.roles.find(row => row.id === id);
    expect(saved.direct).toEqual(summary(id).direct);
    expect(saved.asParent).toEqual(child.inherited.filter(row => row.path[1] === id).map(row => row.action));
    expect(saved.asParent).not.toContain('admin.enter');
    expect(saved.asParent).not.toContain('school.read');
  }
  expect(summary('admin').direct).toContain('admin.enter');
  expect(summary('owner').direct).toContain('admin.enter');
  expect(summary('member').direct).toEqual(['library.read']);
  expect(child.inherited.filter(row => row.action === 'school.curriculum.read')).toHaveLength(2);
  expect(new Set([...child.direct, ...child.inherited.map(row => row.action)])).toEqual(
    new Set(['laundry.read', 'laundry.start', 'school.curriculum.read', 'school.read']));
  expect(summary('school').direct).toEqual(['school.curriculum.read', 'school.read']);
  expect(summary('all').covered.map(row => row.action)).toEqual(
    ['laundry.read', 'laundry.start', 'school.curriculum.read', 'school.read', 'library.read']);
  expect(summary('all').direct).toContain('archive.sync');
  expect(summary('all').direct).toContain('school.station-activity.write');
});

it.each(['laundry', 'nfc'])('carries a new %s action from release to use, denial, revocation and restart', async name => {
  service = name;
  // Before the release: a fixed role, and one that follows future reads.
  const before = await boot('v1');
  await before.change(saveRole('viewer', [`${service}.read`]));
  await before.change(saveRole('watcher', [], [{ serviceId: service, effects: ['read'], includeFuture: true }]));
  await before.change(assign('pat.viewer', 'viewer', 'pat'));
  await before.change(assign('kim.watcher', 'watcher', 'kim'));
  await before.as('pat').read().expect(200);
  await before.as('kim').read().expect(200);
  expect(before.permissions().map(row => row.id)).not.toContain(`${service}.start`);
  const previous = await before.inspect('home');
  expect(previous.roleCatalogVersion).toBe((await before.roleCatalog('home')).roleCatalogVersion);
  const original = await before.as(owners.home).catalog();
  expect(original.openApi.paths[`/${service}/read`].get).toBeTruthy();
  expect(original.openApi.paths[`/${service}/start`]).toBeUndefined();

  // The release arrives. The administration API lists the action by itself.
  const after = await boot('v2');
  const listed = await after.inspect('home');
  const catalog = await after.roleCatalog('home');
  expect(listed.roleCatalogSize).toBe(catalog.permissions.length);
  expect(listed.roleCatalogVersion).toEqual(expect.any(String));
  expect(listed.roleCatalogVersion.length).toBeGreaterThan(0);
  expect(listed.roleCatalogVersion).toBe(catalog.roleCatalogVersion);
  expect(listed.roleCatalogVersion).not.toBe(previous.roleCatalogVersion);
  expect(listed.roleActions).toContain(`${service}.start`);
  expect(listed.roles.find(role => role.id === 'admin').direct).toContain(`${service}.start`);
  const discovered = await after.as(owners.home).catalog();
  const start = discovered.openApi.paths[`/${service}/start`].post;
  const operationId = start['x-dayside-iam'].registeredOperationId ?? start.operationId;
  expect(discovered.permissions.find(row => row.id === `${service}.start`).operations)
    .toContainEqual(expect.objectContaining({ operationId }));
  const previewed = await after.as(owners.home).simulate(operationId).expect(200);
  expect(previewed.body).toMatchObject({ mode: 'simulation', effect: 'allow', conditional: false, policyRevision: listed.revision });
  const reviewed = await after.as(owners.home).review(`${service}.start`, listed.revision).expect(200);
  expect(reviewed.body).toMatchObject({ effect: previewed.body.effect, reason: previewed.body.reason,
    policyRevision: listed.revision, conditional: false });
  expect(started).toBe(0);

  // Administrators gain it. Members and both limited roles do not.
  await after.anonymous().expect(401);
  for (const who of ['ola', 'ada']) await after.as(who).start().expect(200);
  expect(started).toBe(2);
  for (const who of ['pat', 'kim']) {
    const restricted = await after.as(who).catalog();
    expect(restricted.openApi.paths[`/${service}/read`].get).toBeTruthy();
    expect(restricted.openApi.paths[`/${service}/start`]).toBeUndefined();
    expect(restricted.permissions.map(row => row.id)).not.toContain(`${service}.start`);
    await after.as(who).simulate(operationId).expect(404);
    await after.as(who).read().expect(200);
    await after.as(who).start().expect(403);
  }
  expect(started).toBe(2);

  // One role is widened, through a parent. Only its holder gains the action.
  await after.change(saveRole('starter', [`${service}.start`]));
  const preview = await after.change(saveRole('viewer', [`${service}.read`], [], ['starter']));
  expect(preview.changes).toContainEqual(expect.objectContaining({ subject: { kind: 'person', id: 'pat' }, action: `${service}.start` }));
  expect((await after.as('pat').catalog()).openApi.paths[`/${service}/start`].post).toEqual(start);
  const inherited = await after.as('pat').simulate(operationId).expect(200);
  expect(inherited.body).toMatchObject({ mode: 'simulation', effect: 'allow', conditional: false });
  expect(started).toBe(2);
  await after.as('pat').start().expect(200);
  await after.as('kim').start().expect(403);
  expect(started).toBe(3);

  // The other household is unaffected, and nobody reaches across.
  expect((await after.as('paz', 'other').catalog()).openApi.paths[`/${service}/start`]).toBeUndefined();
  expect((await after.as('amir', 'other').catalog()).openApi.paths[`/${service}/start`].post).toEqual(start);
  await after.as('ada').simulate(operationId, { household: 'other' }).expect(403);
  await after.as('paz', 'other').start().expect(403);
  await after.as('amir', 'other').start().expect(200);
  await after.as('ada').start('?household=other').expect(404);
  expect(started).toBe(4);

  // A restart keeps the decision. Revocation then survives one too.
  const restarted = await boot('v2');
  await restarted.as('pat').start().expect(200);
  expect((await restarted.inspect('home')).roleCatalogVersion).toBe(listed.roleCatalogVersion);
  await restarted.change({ kind: 'revoke', assignmentId: 'pat.viewer' });
  await restarted.as('pat').simulate(operationId).expect(404);
  expect((await restarted.as('pat').catalog()).openApi.paths[`/${service}/start`]).toBeUndefined();
  await restarted.as('pat').start().expect(403);
  await restarted.as('pat').read().expect(403);
  const again = await boot('v2');
  await again.as('pat').simulate(operationId).expect(404);
  await again.as('pat').start().expect(403);
  await again.as('kim').read().expect(200);
  expect(started).toBe(5);
});

it('keeps an explicit denial above the default an administrator receives', async () => {
  const app = await boot('v2');
  const first = await app.as('ada').start();
  expect(first.status, JSON.stringify(first.body)).toBe(200);
  const { revision, ...policy } = app.runtime.policies.read('home');
  app.runtime.policies.activate('home', revision, { ...policy, grants: [...policy.grants, { id: 'deny.ada.start',
    action: `${service}.start`, scope: 'household', effect: 'deny', grantee: { kind: 'person', id: 'ada' } }] });
  await app.as('ada').start().expect(403);
  await app.as('ola').start().expect(200);
  await (await boot('v2')).as('ada').start().expect(403);
  expect(started).toBe(2);
});

it('keeps the rest of a role when a feature it names is no longer installed', async () => {
  const app = await boot('v2');
  await app.change(saveRole('helper', [`${service}.read`, `${service}.start`]));
  await app.change(assign('pat.helper', 'helper', 'pat'));
  await app.as('pat').start().expect(200);
  const without = await boot('v1');
  await without.as('pat').read().expect(200);
  await without.as('ada').read().expect(200);
  await (await boot('v2')).as('pat').start().expect(200);
});
