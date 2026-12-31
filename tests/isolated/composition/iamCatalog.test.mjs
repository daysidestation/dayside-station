import { observeOutcome } from '../../_lib/api-contract/observeOutcome.mjs';
// @vitest-environment node
import { mountInspectableRouter } from '#system/http/inspectableRouterMount.mjs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import { createAdminRouter } from '#api/v1/routers/admin/index.mjs';
import { signToken } from '#system/auth/jwt.mjs';
import { tokenResolver, SESSION_COOKIE } from '#api/middleware/tokenResolver.mjs';
import { permissionGate } from '#api/middleware/permissionGate.mjs';
import { createAccessFoundation, installedContracts } from '#composition/access/foundation.mjs';
import { createApiExplorerRouter } from '#api/v1/routers/apiExplorer.mjs';
import { createPolicyAdministration, iamContracts, nativePilotContract } from '#composition/access/policyAdministration.mjs';
import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';
import { compileContracts } from '#composition/access/contractCatalog.mjs';
import { loadContractManifests } from '#system/config/apiContractLoader.mjs';
import { inventory } from '../../../scripts/access/api-inventory.mjs';
import { iamBrowserMounts } from './iamBrowserFixtures.mjs';
import { mountAdministration, createAccessModel, createAccessModelRouter } from '../../../__capabilities/iam/server/public.mjs';
import { accessModelAuthority } from '#composition/access/accessModelSources.mjs';
import { checkHistoryExamples } from '../api/access/explorerProof.mjs';

const path = '/api/v1/admin/access';
const logger = { info() {}, warn() {}, error() {}, debug() {}, child() { return this; } };
const permission = (id, scope, resourceType, effects, callerKinds = ['account']) => ({
  id, label: 'Fixture permission', serviceId: 'nfc', scope, resourceType, effects, defaultRoles: [], sensitive: false,
  resolver: id, callerKinds, surfaces: ['browser'], proof: ['session'],
});
const fixturePermissions = [
  permission('nfc.tags.map', 'household', 'device', ['write']),
  permission('nfc.tags.read', 'household', 'device', ['read']),
  permission('nfc.taps.submit', 'household', 'device', ['execute']),
  permission('nfc.household.read', 'household', 'household', ['read']),
  permission('nfc.tags.submit', 'household', 'service', ['read', 'write'], ['service']),
  permission('nfc.install', 'system', 'device', ['provision']),
];
const operations = fixturePermissions.filter(({ id }) => id !== 'nfc.taps.submit').map(({ id }) => ({
  surfaceId: 'unattributed-http', channel: 'http', operation: `POST /fixture/${id}`,
  variant: '', action: id, operationId: id === 'nfc.household.read' ? 'nfc.household' : id, access: 'protected',
  ...(id === 'nfc.tags.map' ? { additionalActions: ['nfc.tags.read'] } : {}),
  http: { security: [{ session: [] }], responses: { 200: { description: 'OK' } } },
}));
const tapOperation = {
  surfaceId: 'http.device', channel: 'http', operation: 'POST /api/v1/device/:deviceId/nfc/taps',
  variant: '', action: 'nfc.taps.submit', operationId: 'nfc.taps', access: 'protected',
  additionalActions: ['nfc.tags.read'], additionalActionConditions: { 'nfc.tags.read': 'tag_lookup' },
  http: { security: [{ device: [] }], description: 'A lookup requires nfc.tags.read.',
    responses: { 200: { description: 'OK' } } },
};
operations.push(tapOperation);

function checkedExamples(paths) {
  checkHistoryExamples(paths);
  const explorerPath = '/api/v1/admin/api-explorer';
  const ownReview = paths[path + '/effective'].post;
  const ownSimulation = paths[explorerPath + '/explain'].post;
  const examplesOf = operation => Object.values(operation.requestBody.content['application/json'].examples).map(row => row.value);
  const [[reviewed, ...moreReviews], [simulated, ...moreSimulations]] = [ownReview, ownSimulation].map(examplesOf);
  expect([...moreReviews, ...moreSimulations]).toEqual([]);
  expect(reviewed.action).toBe(ownReview['x-dayside-iam'].variants[''].action);
  expect(simulated.operationId).toBe(ownSimulation.operationId);
  expect(Object.hasOwn(ownSimulation['x-dayside-iam'].variants, simulated.variant)).toBe(true);
  for (const example of [reviewed, simulated]) {
    for (const value of [example.action, example.operationId].filter(id => id !== undefined)) {
      expect(value).toMatch(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,121}$/);
      expect(['nfc.tags.read', 'nfc.household.read', 'nfc.household']).not.toContain(value);
    }
  }
  return { reviewed, simulated };
}

it('rejects another valid permission in an IAM history example', () => {
  const [manifest] = loadContractManifests(iamContracts.owners);
  const paths = {};
  for (const route of [path + '/effective', '/api/v1/admin/api-explorer/explain', path + '/history']) {
    const row = manifest.operations.find(entry => entry.operation.endsWith(' ' + route) && !entry.operation.startsWith('HEAD '));
    const method = row.operation.split(' ')[0].toLowerCase();
    paths[route] = { [method]: { ...structuredClone(row.http), operationId: row.operationId,
      'x-dayside-iam': { variants: { '': { action: row.action, access: row.access } } } } };
  }
  expect(() => checkedExamples(paths)).not.toThrow();
  const example = paths[path + '/history'].get.responses[200].content['application/json'].examples.oneRole;
  example.value.history[0].actions.push('access.policy.read');
  expect(() => checkedExamples(paths)).not.toThrow();
  example.value.history[0].actions.push('admin.enter');
  expect(() => checkedExamples(paths)).toThrow();
});

it.each([false, true])('lists current eligible actions only (enforce=%s)', async enforce => {
  const root = mkdtempSync(join(tmpdir(), 'dayside-iam-catalog-'));
  try {
    const configService = {
      getDataDir: () => root, getHouseholdPath: (key, id) => join(root, id, key),
      getAllHouseholdIds: () => ['home', 'other'], householdExists: id => ['home', 'other'].includes(id),
    };
    const dataService = new DataService({ configService });
    dataService.system.writeAtomic('auth/home-registry', { schema: 'dayside-homes/v1', revision: 1,
      homes: configService.getAllHouseholdIds().map(householdId => ({ householdId, primary: householdId === 'home',
        personIds: ['alice', 'bob'].map(name => `${householdId}-${name}`) })) });
    let now = Date.now();
    const runtime = createAccessFoundation({ configService, dataService, contractRegistry: iamContracts, clock: () => now });
    const assumptionAudits = [];
    const auditSink = runtime.audit;
    runtime.audit = event => {
      if (event.action === 'explorer.assume') assumptionAudits.push(event);
      return auditSink(event);
    };
    const identities = {};
    for (const householdId of configService.getAllHouseholdIds()) {
      const members = ['alice', 'bob'].map(name => {
        const personId = `${householdId}-${name}`;
        return { householdId, personId, accountId: personId, storageKey: personId,
          ageClass: 'adult', active: true, revision: 1, roles: name === 'alice' ? ['owner', 'admin'] : ['member'] };
      });
      runtime.memberships.write(householdId, { householdId, schema: 'household-memberships/v1', revision: 1, members });
      runtime.policies.activate(householdId, 0, { grants: ['admin.enter', 'grants.change'].map(action => ({
        id: action, action, scope: 'household', effect: 'allow', grantee: { kind: 'role', id: 'admin' },
      })) });
      identities[householdId] = { householdId, membership: runtime.directory.member(householdId, members[0].personId),
        actor: { kind: 'account', id: members[0].accountId }, session: { id: `${householdId}-session`, authMethod: 'passkey', proofAt: now, expiresAt: now + 60000 },
        evidence: [{ kind: 'session', ref: `${householdId}-session`, expiresAt: now + 60000 }] };
    }
    let identity = identities.home;
    let active = true;
    let householdId = 'home';
    runtime.routes = { enabledFor: () => true, isCurrent: () => true };
    runtime.eligibilityConflicts = () => false;
    runtime.sessionStore = { resolve: ({ sid, householdId, accountId }) => active && sid === identity.session.id
      && householdId === identity.householdId && accountId === identity.actor.id ? identity.session : null };
    const jwtConfig = { issuer: 'dayside-fixture', algorithm: 'HS256' };
    const jwtSecret = 'fixture-key';
    const authenticate = tokenResolver({ jwtConfig, jwtSecret, sessionStore: runtime.sessionStore,
      scopedSessions: { memberships: runtime.directory } });
    const api = createPolicyAdministration({ runtime, dataService,
      browserCutover: { surface: () => ({ enabledFor: () => true, revisionFor: () => 1 }) } });
    const capture = await captureExpressAssembly({ Router: express.Router, catalog: runtime.catalog,
      policyRuntime: () => ({ runtime, primary: 'home', enforce }), assemble: () => {
        const router = express.Router();
        const admin = createAdminRouter({ logger, listManagementService: {}, yamlConfigFileService: {}, appsConfigService: {},
          schedulerAdminService: {}, integrationsQueryService: {}, householdAdminService: {}, adminImageService: {},
          adminArtService: { listWorks() {}, patchWork() {} } });
        admin.use('/access', createAccessModelRouter({
          model: async () => createAccessModel({ mode: enforce ? 'enforce' : 'off' }),
          authorize: accessModelAuthority({ scopedAuth: runtime, householdId: 'home', checkAuthority: async () => ({ allowed: false }) }),
        }));
        mountAdministration(admin, api, { path: '/access' });
        mountInspectableRouter(admin, '/api-explorer', createApiExplorerRouter(api.explorer));
        router.use(express.json(), (req, res, next) => {
          req.householdId = householdId;
          if (req.headers.cookie) return authenticate(req, res, next);
          req.authIdentity = identity; req.user = identity.actor; req.roles = ['admin']; next();
        });
        router.use('/api/v1', permissionGate({ requireAdmission: enforce, roles: { admin: { apps: ['admin'] } },
          appRoutes: { admin: ['admin/*'] }, inheritedAdmission: (...args) => runtime.inheritedAdmission(...args) }));
        router.use('/api/v1/admin', admin);
        router.get('/api/v1/finance', (_req, res) => res.sendStatus(200));
        for (const row of operations) router.post(row.operation.slice(5), (_req, res) => res.sendStatus(200));
        return router;
      } });
    // Install the production IAM declaration from actual assembly observations.
    expect(installedContracts.owners).toContain('__capabilities/iam');
    const observed = inventory({ ...capture, mounted: [...capture.mounted, ...iamBrowserMounts()] }).rows;
    expect(observed.filter(row => row.operation?.includes('api-explorer'))).toEqual(expect.arrayContaining([expect.objectContaining({ surfaceId: 'http.access' })]));
    expect(runtime.installContracts(observed).issues).toEqual([]);
    // Add synthetic compiled NFC declarations before its real registry is delivered in Task 7.
    const resolve = ctx => ({ type: 'device', id: `${ctx.householdId}-device`, householdId: ctx.householdId });
    // The synthetic tap is mounted directly on the test router. Supply the
    // surface its real device router would have registered for that mount.
    const fixtureRows = observed.map(row => row.operation === tapOperation.operation ? { ...row, surfaceId: tapOperation.surfaceId } : row);
    const resolvers = { ...iamContracts.resolvers, 'nfc.tags.map': resolve, 'nfc.taps.submit': resolve,
      'nfc.household.read': () => ({ type: 'household', id: 'other', householdId: 'other' }),
      'nfc.tags.submit': () => null, 'nfc.install': () => null };
    const compiled = compileContracts({ catalog: runtime.catalog,
      manifests: [...loadContractManifests(iamContracts.owners).map(nativePilotContract), { version: 1, owner: '__capabilities/device-dispatch', permissions: fixturePermissions, operations }],
      rows: fixtureRows, resolvers: { ...resolvers, 'nfc.tags.read': () => ({ type: 'device', id: 'other-device', householdId: 'other' }) } });
    expect(compiled.issues).toEqual([]);
    expect(compiled.openApi.paths[path + '/effective'].post).toMatchObject({ operationId: 'iam.effective.explain' });
    for (const id of ['home', 'other']) {
      const policy = runtime.policies.read(id);
      const extra = (enforce ? ['access.policy.read', 'access.policy.write'] : []).map(action => ({
        id: action, action, scope: 'household', effect: 'allow', grantee: { kind: 'role', id: 'admin' },
      }));
      extra.push({ id: 'explorer.assume.admin', action: 'explorer.assume', scope: 'household', effect: 'allow', grantee: { kind: 'role', id: 'admin' } });
      extra.push({ id: 'nfc.map.target', action: 'nfc.tags.map', scope: 'resource', effect: 'allow',
        grantee: { kind: 'role', id: 'admin' }, resource: { type: 'device', id: `${id}-device` } });
      extra.push({ id: 'nfc.read', action: 'nfc.tags.read', scope: 'household', effect: 'allow', grantee: { kind: 'role', id: 'admin' } });
      runtime.policies.activate(id, policy.revision, { ...policy, roles: [{ id: 'teacher', name: 'Teacher', direct: ['nfc.tags.map'], parents: [] }, { id: 'reader', name: 'Reader', direct: ['explorer.view'], parents: [] }], grants: [...policy.grants, ...extra] });
    }
    const app = express().use(capture.result);
    // The read-only access model: its declarations compile against the mounted routes, an
    // administrator reads it in both modes, and a member is refused in both.
    const [declared] = loadContractManifests(iamContracts.owners);
    const modelOperations = declared.operations.filter(row => row.operationId.startsWith('iam.model.'));
    expect(modelOperations.map(row => row.operation).sort()).toEqual(['coverage/:kind/:id', 'model', 'operation-tree', 'operations', 'operations/:id', 'permission-tree', 'permissions/:id',
      'principals/:kind/:id', 'refusals', 'roles/:id', 'search', 'system'].flatMap(route => ['GET', 'HEAD'].map(method => `${method} ${path}/${route}`)).sort());
    expect(observed.filter(row => row.observed && modelOperations.some(entry => entry.operation === row.operation))).toHaveLength(modelOperations.length);
    const summary = await request(app).get(path + '/model').expect(200);
    expect(summary.headers['cache-control']).toMatch(/no-store/);
    expect(summary.body).toMatchObject({ mode: enforce ? 'enforce' : 'off', counts: { people: null, permissions: 0 } });
    await request(app).get(path + '/operations/none').expect(404);
    const administrator = identity;
    const other = runtime.directory.member('home', 'home-bob');
    identity = { ...administrator, membership: other, actor: { kind: 'account', id: other.accountId } };
    for (const route of ['/model', '/operations', '/operations/none', '/permissions/none', '/roles/admin', '/principals/person/home-bob', '/coverage/person/home-bob', '/search?query=a', '/refusals', '/system', '/permission-tree', '/operation-tree?rows=1']) {
      expect([route, (await request(app).get(path + route)).status]).toEqual([route, 403]);
    }
    identity = administrator;
    const explorerPath = '/api/v1/admin/api-explorer';
    const explorer = await request(app).get(explorerPath + '/catalog').expect(200);
    expect(explorer.headers['cache-control']).toBe('no-store');
    expect(explorer.body.openApi.paths['/fixture/nfc.tags.map']).toBeTruthy();
    expect(explorer.body.openApi.paths['/fixture/nfc.tags.read']).toBeUndefined();
    expect(explorer.body.permissions.map(row => row.id)).not.toContain('nfc.tags.read');
    const tap = explorer.body.openApi.paths['/api/v1/device/{deviceId}/nfc/taps'].post;
    expect(tap['x-dayside-iam'].variants['']).toMatchObject({ action: 'nfc.taps.submit', additionalActions: [] });
    expect(explorer.body.openApi.paths['/fixture/nfc.household.read']).toBeUndefined();
    expect(explorer.text).not.toContain('nfc.tags.read');
    expect(explorer.text).not.toContain('tag_lookup');
    expect(explorer.text).not.toContain('nfc.household');
    await request(app).head(explorerPath + '/catalog').expect(200);
    const selectionBody = { roleId: 'reader', subjectId: 'home-alice', resource: { type: 'app', id: 'admin', householdId: 'home' },
      reason: 'diagnostics', expiresAt: now + 30000 };
    const signed = req => req.set('Cookie', `${SESSION_COOKIE}=${signToken({ aid: identity.actor.id, hid: identity.householdId,
      sub: identity.membership.personId, sid: identity.session.id }, jwtSecret, { ...jwtConfig, expiresIn: '1h' })}`);
    const issue = body => signed(request(app).post(explorerPath + '/assumption')).send({ ...selectionBody, ...body });
    const issued = await issue({}).expect(200);
    const handle = issued.body.opaqueHandle;
    expect(handle).toMatch(/^[0-9a-f-]{36}$/);
    const assumed = (path = explorerPath + '/catalog') => signed(request(app).get(path)).set('X-Explorer-Assumption', handle);
    const scoped = await assumed().expect(200);
    expect(scoped.body.permissions.map(row => row.id)).toEqual(['explorer.view']);
    expect(scoped.body.openApi.paths['/fixture/nfc.tags.map']).toBeUndefined();
    await assumed('/api/v1/admin/access/catalog').expect(403);
    await assumed('/api/v1/finance').expect(403);
    expect(assumptionAudits.at(-1)).toMatchObject({ realActor: undefined, effectiveActor: 'home-alice', reason: 'assumption_refused' });
    const invalidCookie = request(app).get(explorerPath + '/catalog').set('Cookie', `${SESSION_COOKIE}=invalid`).set('X-Explorer-Assumption', handle);
    expect([401, 403]).toContain((await invalidCookie).status);
    expect(assumptionAudits.at(-1)).toMatchObject({ realActor: undefined, effectiveActor: 'home-alice', reason: 'assumption_refused' });
    await request(app).post('/fixture/nfc.tags.map').set('X-Explorer-Assumption', handle).expect(403);
    await request(app).post(explorerPath + '/explain').set('X-Explorer-Assumption', handle).expect(403);
    await issue({ subjectId: 'home-bob' }).expect(403);
    await issue({ roleId: 'oculusDei' }).expect(403);
    await issue({ resource: { type: 'device', id: 'home-device', householdId: 'home' } }).expect(403);
    const sessionIdentity = identity;
    identity = { ...identity, session: { ...identity.session, id: 'different-browser' } };
    await assumed().expect(403);
    identity = sessionIdentity;
    active = false;
    expect([401, 403]).toContain((await assumed()).status);
    active = true;
    await signed(request(app).delete(explorerPath + '/assumption')).set('X-Explorer-Assumption', handle).expect(200);
    await assumed().expect(403);
    await signed(request(app).get(explorerPath + '/catalog')).set('X-Explorer-Assumption', 'unknown').expect(403);
    const revised = (await issue({}).expect(200)).body.opaqueHandle;
    const previousPolicy = runtime.policies.read('home');
    runtime.policies.activate('home', previousPolicy.revision, { ...previousPolicy, grants: previousPolicy.grants.filter(row => row.action !== 'explorer.assume') });
    await signed(request(app).get(explorerPath + '/catalog')).set('X-Explorer-Assumption', revised).expect(403);
    await issue({}).expect(403);
    const curtailed = runtime.policies.read('home');
    runtime.policies.activate('home', curtailed.revision, { ...curtailed, grants: previousPolicy.grants });
    const currentHandle = (await issue({}).expect(200)).body.opaqueHandle;
    const realAudit = runtime.audit;
    runtime.audit = () => false;
    await signed(request(app).get(explorerPath + '/catalog')).set('X-Explorer-Assumption', currentHandle).expect(403);
    runtime.audit = realAudit;
    const shortHandle = (await issue({ expiresAt: now + 500 }).expect(200)).body.opaqueHandle;
    now += 501;
    runtime.audit = event => event.reason === 'assumption_expired' ? false : realAudit(event);
    await issue({}).expect(403);
    await signed(request(app).get(explorerPath + '/catalog')).set('X-Explorer-Assumption', shortHandle).expect(403);
    runtime.audit = realAudit;
    await issue({}).expect(200);
    expect(assumptionAudits.filter(row => row.reason === 'assumption_expired')).toEqual([
      expect.objectContaining({ realActor: 'home-alice', effectiveActor: 'home-alice', effect: 'ended' }),
    ]);
    await signed(request(app).get(explorerPath + '/catalog')).set('X-Explorer-Assumption', shortHandle).expect(403);

    const explain = body => request(app).post(explorerPath + '/explain').send({ variant: '', params: {}, ...body });
    const explanation = await explain({ operationId: 'nfc.tags.map' }).expect(200);
    const effective = await request(app).post(path + '/effective').send({
      subject: { kind: 'account', id: identity.actor.id }, action: 'nfc.tags.map',
      resource: { type: 'device', id: 'home-device', householdId: 'home' },
      revision: runtime.policies.read('home').revision,
    }).expect(200);
    expect(explanation.body).toEqual({ ...effective.body, mode: 'simulation', additionalPermissions: { decisions: [], unresolved: true } });
    expect(explanation.text).not.toContain('nfc.tags.read');
    expect((await explain({ operationId: 'nfc.tags.map', roleId: 'teacher' })).body.roleSources)
      .toContainEqual(expect.objectContaining({ roleId: 'teacher' }));
    await explain({ operationId: 'nfc.tags.read', roleId: 'teacher' }).expect(404);
    active = false;
    await request(app).get(explorerPath + '/catalog').expect(403);
    active = true;
    const discovery = await request(app).get(`${path}/catalog`).expect(200);
    const rows = discovery.body.permissions;
    expect(rows.map(r => r.id)).toContain('nfc.tags.map');
    expect(rows.some(r => r.scope === 'system')).toBe(false);
    expect(rows).toContainEqual(expect.objectContaining({ id: 'nfc.tags.submit', serviceId: 'nfc', effects: ['read', 'write'] }));
    expect(discovery.body).toEqual({ permissions: expect.any(Array), roleCatalogVersion: expect.stringMatching(/\S/) });
    expect(discovery.text).not.toMatch(/home-alice|home-bob|home-session|home-device/);
    expect((await request(app).head(`${path}/catalog`)).status).toBe(200);
    const targets = await request(app).get(`${path}/targets?roleId=teacher`).expect(200);
    expect(targets.body).toEqual({ targets: [] });
    expect(targets.headers['cache-control']).toBe('no-store');
    await request(app).head(`${path}/targets?roleId=teacher`).expect(200);
    const selection = { subject: { kind: 'person', id: 'home-alice' }, action: 'nfc.tags.map',
      resource: { type: 'device', id: 'home-device', householdId: 'home' }, revision: runtime.policies.read('home').revision };
    const explained = await request(app).post(path + '/effective').send(selection).expect(200);
    expect(explained.body).toMatchObject({ effect: 'allow', reason: 'granted', conditional: false, policyRevision: selection.revision });
    expect(explained.headers['cache-control']).toBe('no-store');
    // The stored policy cannot be read: every one of these says so.
    const { readForDecision, read } = runtime.policies;
    const outage = () => { throw Object.assign(new Error('Policy storage is out'), { code: 'store_unreadable' }); };
    const heldHandle = (await issue({}).expect(200)).body.opaqueHandle;
    const outages = [
      ['explorer.assumption.issue', () => issue({})],
      ['explorer.assumption.revoke', () => signed(request(app).delete(explorerPath + '/assumption')).set('X-Explorer-Assumption', heldHandle)],
      ['explorer.catalog.list', () => request(app).get(explorerPath + '/catalog')],
      ['explorer.catalog.head', () => request(app).head(explorerPath + '/catalog')],
      ['explorer.operation.explain', () => explain({ operationId: 'nfc.tags.map' })],
      ['iam.catalog.list', () => request(app).get(path + '/catalog')],
      ['iam.catalog.head', () => request(app).head(path + '/catalog')],
      ['iam.targets.list', () => request(app).get(path + '/targets?roleId=teacher')],
    ];
    runtime.policies.readForDecision = runtime.policies.read = outage;
    const answered = [];
    for (const [id, send] of outages) answered.push([id, (observeOutcome(id, 'unavailable', await send())).status]);
    Object.assign(runtime.policies, { readForDecision, read });
    expect(answered).toEqual(outages.map(([id]) => [id, 503]));
    // The example each review shows can be sent by whoever may read it, and names nothing but its own permission.
    const shown = (await request(app).get(explorerPath + '/catalog').expect(200)).body.openApi.paths;
    const { reviewed, simulated } = checkedExamples(shown);
    const review = await request(app).post(path + '/effective')
      .send({ ...reviewed, subject: { ...reviewed.subject, id: 'home-alice' }, revision: selection.revision });
    const simulation = await request(app).post(explorerPath + '/explain').send(simulated);
    expect([review.status, simulation.status]).toEqual([200, 200]);
    expect(review.body).toMatchObject({ effect: 'allow', conditional: false, policyRevision: selection.revision });
    expect(simulation.body).toMatchObject({ effect: 'allow', mode: 'simulation', policyRevision: selection.revision });
    expect([reviewed.action, simulated.operationId]).toEqual(['admin.enter', 'explorer.operation.explain']);
    active = false;
    await request(app).post(path + '/effective').send(selection).expect(403);
    const expired = await request(app).get(`${path}/catalog`);
    expect(expired.status).toBe(403);
    await request(app).head(`${path}/catalog`).expect(403);
    await request(app).get(`${path}/targets?roleId=teacher`).expect(403);
    active = true;
    identity = identities.other;
    await request(app).post(path + '/effective').send(selection).expect(403);
    await request(app).get(`${path}/catalog`).expect(403);
    householdId = 'other';
    expect((await request(app).get(`${path}/catalog`).expect(200)).body).toEqual(discovery.body);
    identity = { ...identities.other, actor: { kind: 'account', id: 'other-bob' }, membership: runtime.directory.member('other', 'other-bob') };
    await request(app).get(`${path}/catalog`).expect(403);
    householdId = 'home';
    identity = identities.home;
    const page = await request(app).get(path).expect(200);
    expect(page.body.catalogAvailable).toBe(true);
    expect(page.body.roleCatalogVersion).toBe(discovery.body.roleCatalogVersion);
    expect(page.body.effectiveSubjects).toContainEqual(expect.objectContaining({
      kind: 'person', id: 'home-alice', actions: expect.arrayContaining([expect.objectContaining({ id: 'nfc.tags.map',
        resources: [{ type: 'device', id: 'home-device', label: 'home-device' }] })]),
    }));
    expect(page.body.roles).toContainEqual(expect.objectContaining({ id: 'admin', direct: expect.any(Array), future: expect.any(Array), futureActions: expect.any(Array) }));
    expect(page.body.permissions).toContainEqual(expect.objectContaining({ personId: 'home-alice', action: 'nfc.tags.map', serviceId: 'nfc', effects: ['write'], access: 'allowed' }));
    expect(page.body.permissions).toContainEqual(expect.objectContaining({ personId: 'home-alice', action: 'nfc.tags.read', access: 'conditional' }));
    const candidate = { householdId, personId: 'home-bob', action: 'finance.overview.read', effect: 'allow' };
    const preview = await request(app).post(`${path}/preview`).send({ revision: page.body.revision, candidate }).expect(200);
    expect(runtime.policies.read(householdId).revision).toBe(page.body.revision);
    await request(app).post(`${path}/activate`).send({ revision: page.body.revision, digest: preview.body.digest }).expect(200);
    expect(runtime.policies.read(householdId).revision).toBe(page.body.revision + 1);
    // Last, because compiling changes the catalog: under enforcement the model's declarations
    // match the routes as they are registered, with nothing left to review.
    if (enforce) {
      const pilot = nativePilotContract(declared);
      const modelManifest = { ...pilot, permissions: [...pilot.permissions, declared.permissions.find(row => row.id === 'access.policy.read')],
        operations: [...pilot.operations, ...modelOperations] };
      expect(compileContracts({ catalog: runtime.catalog, rows: fixtureRows, resolvers: { ...resolvers, 'nfc.tags.read': resolve },
        manifests: [modelManifest, { version: 1, owner: '__capabilities/device-dispatch', permissions: fixturePermissions, operations }] }).issues).toEqual([]);
      const current = runtime.policies.read(householdId);
      runtime.policies.activate(householdId, current.revision, { ...current, grants: [...current.grants,
        ...['nfc.tags.read', 'nfc.household.read'].map(action => ({
          id: 'deny.' + action, action, scope: 'household', effect: 'deny', grantee: { kind: 'person', id: identity.membership.personId },
        }))] });
      const filtered = await request(app).get(explorerPath + '/catalog').expect(200);
      const paths = filtered.body.openApi.paths;
      for (const endpoint of ['operations', 'operations/{id}', 'permissions/{id}', 'operation-tree']) {
        const schema = paths[path + '/' + endpoint].get.responses[200].content['application/json'].schema;
        expect(JSON.stringify(schema)).toContain('additionalActionConditions');
      }
      expect(paths['/fixture/nfc.tags.map']).toBeTruthy();
      expect(paths['/fixture/nfc.tags.read']).toBeUndefined();
      expect(filtered.text).not.toMatch(/nfc\.tags\.read|tag_lookup/);
      expect(filtered.text).not.toContain('nfc.household');
      checkedExamples(paths);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});
