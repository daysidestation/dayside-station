// @vitest-environment node
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import { workloadManagementRouter } from '#api/v1/routers/device.mjs';
import { compileContracts } from '#composition/access/contractCatalog.mjs';
import { createAccessFoundation } from '#composition/access/foundation.mjs';
import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';
import { validateApiDocument, validateApiPayload } from '#composition/access/openApiValidation.mjs';
import { createPolicyAdministration } from '#composition/access/policyAdministration.mjs';
import { createWorkloads } from '#composition/access/workloads.mjs';
import { loadContractManifests } from '#system/config/apiContractLoader.mjs';
import { inventory } from '../../../scripts/access/api-inventory.mjs';
import { mountAccessMode, mountAdministration, createAccessModel, createAccessModelRouter } from '../../../__capabilities/iam/server/public.mjs';
import { accessModelAuthority } from '#composition/access/accessModelSources.mjs';
import * as sharedScreenPolicy from '#apps/auth/sharedScreen.mjs';

// Each case walks real files or compiles the contract: on a busy host that can exceed the default limit.
vi.setConfig({ testTimeout: 120_000 });

const path = '/api/v1/admin/access';
const workloads = path + '/workloads';
const actions = ['access.policy.read', 'access.policy.write', 'installation.workloads.write'];

it('keeps household policy and installation credentials behind their separate administrators', async ({ onTestFinished }) => {
  const root = mkdtempSync(join(tmpdir(), 'dayside-access-contract-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const configService = { getDataDir: () => root, getHouseholdPath: (key, id) => join(root, id, key),
    getAllHouseholdIds: () => ['home'], householdExists: id => id === 'home' };
  const dataService = new DataService({ configService });
  dataService.system.writeAtomic('auth/home-registry', { schema: 'dayside-homes/v1', revision: 1,
    homes: [{ householdId: 'home', primary: true, personIds: ['ola', 'ada', 'pat'] }] });
  let installationOwner = true;
  const runtime = createAccessFoundation({ configService, dataService, installationAuthority: {
    rolesFor: id => id === 'ola' && installationOwner ? ['installation-owner', 'installation-admin'] : [] } });
  const members = ['ola', 'ada', 'pat'].map(personId => ({ householdId: 'home', personId, accountId: personId, storageKey: personId,
    ageClass: 'adult', active: true, revision: 1, roles: personId === 'ola' ? ['owner', 'admin'] : personId === 'ada' ? ['admin'] : ['member'] }));
  runtime.memberships.write('home', { householdId: 'home', schema: 'household-memberships/v1', revision: 1, members });
  let current = true;
  let proofAt = Date.now();
  let actor = null;
  const modes = [];
  const session = () => ({ id: 'session', authMethod: 'passkey', proofAt, expiresAt: Date.now() + 60000 });
  Object.assign(runtime, { routes: { enabledFor: () => true, isCurrent: () => current }, eligibilityConflicts: () => false,
    sessionStore: { resolve: () => current ? session() : null } });
  const subject = { kind: 'service', id: 'agent' };
  const phone = { kind: 'device', id: 'phone' };
  dataService.household.writeAtomic('auth/workloads', { entries: [
    { ...subject, credentialId: 'den-agent', usages: ['lens'], grants: [], expiresAt: Date.now() + 60000 },
    { ...phone, credentialId: 'den-phone', ownerPersonId: 'pat', usages: ['phone-inbox'], grants: [] },
  ] }, 'home');
  const registry = createWorkloads({ runtime, dataService, householdIds: () => ['home'] });
  const administration = createPolicyAdministration({ runtime, dataService, browserCutover: { surface: () => ({ enabledFor: () => false }) } });
  const capture = await captureExpressAssembly({ Router: express.Router, catalog: runtime.catalog,
    policyRuntime: () => ({ runtime, primary: 'home', enforce: true }),
    assemble() {
      const app = express();
      app.use(express.json(), (req, _res, next) => {
        req.householdId = 'home';
        if (actor) {
          req.user = { sub: actor, hid: 'home' };
          req.authIdentity = { householdId: 'home', actor: { kind: 'account', id: actor }, membership: runtime.directory.member('home', actor),
            session: session(),
            evidence: [{ kind: 'session', ref: 'session', expiresAt: Date.now() + 60000 }] };
        }
        next();
      });
      app.use(workloads, workloadManagementRouter(registry, { sharedScreen: sharedScreenPolicy,
        screensFor: () => [{ id: 'den', name: 'Den screen' }, { id: 'hall' }] }));
      // The read-only model, over a small invented catalog and this household's own policy and members.
      const thing = { id: 'thing.read', label: 'Read things', serviceId: 'thing', resourceType: 'router', scope: 'household', defaultRoles: [], sensitive: false, effects: ['read'] };
      app.use(path, createAccessModelRouter({
        authorize: accessModelAuthority({ scopedAuth: runtime, householdId: 'home', checkAuthority: async () => ({ allowed: false }) }),
        coverage: (req, question) => administration.coverage(req.authIdentity, question),
        model: async () => createAccessModel({
          mode: 'enforce', live: 'on', liveState: 'enforced', policySaved: true, rosterSaved: true, policy: runtime.policies.read('home'), roster: runtime.memberships.read('home'),
          manifests: [{ owner: '__app_modules/thing', permissions: [thing], operations: [
            { operationId: 'thing.list', channel: 'http', operation: 'GET /api/v1/thing', variant: '', action: 'thing.read', access: 'protected' }] }],
          screens: { paired: [{ id: 'den', label: 'Den screen', areas: [{ id: 'home', act: false }], opens: [{ operation: 'GET /api/v1/thing', area: 'home', kind: 'view' }] }] },
          services: [{ id: 'agent', name: 'Agent', source: 'services.mjs', live: { sends: [], hears: [] },
            calls: [{ entry: 'GET /thing', operation: 'GET /api/v1/thing', conditional: false }] }],
        }),
      }));
      app.use(path, mountAdministration(express.Router(), administration, { includeCatalog: false }));
      app.use(path, mountAccessMode(express.Router(), {
        read: () => ({ mode: 'off', live: 'on', enforce: { ready: false, missing: ['No release is pinned.'], procedure: 'runbook' } }),
        set(mode) { modes.push(mode); return mode; },
      }, { path: '/mode', admitted: req => req.authIdentity?.householdId === req.householdId }));
      return app;
    } });
  const observed = inventory({ mounted: capture.mounted, registrations: runtime.catalog.inventory() });
  // Only the access routers are mounted here; the installed capture covers every other surface.
  expect(observed.issues.filter(row => row.surfaceId === 'http.access' || row.code !== 'unmounted')).toEqual([]);
  const manifests = loadContractManifests(['__capabilities/iam', '__backend']).map(manifest => ({ version: manifest.version, owner: manifest.owner, components: manifest.components,
    permissions: manifest.permissions.filter(row => actions.includes(row.id)),
    operations: manifest.operations.filter(row => actions.includes(row.action)) }));
  // Membership changes are mounted only before scoped sign-in (membershipChanges.test.mjs).
  const unscoped = manifests.flatMap(row => row.operations).filter(row => row.operationId.startsWith('iam.membership.'));
  expect(unscoped.map(row => row.operationId).sort()).toEqual([
    'iam.membership.activate', 'iam.membership.check', 'iam.membership.preview', 'iam.membership.read',
  ]);
  for (const manifest of manifests) manifest.operations = manifest.operations.filter(row => !unscoped.includes(row));
  // Seventeen policy, history, mode and credential operations and twelve model routes with HEAD forms.
  expect(manifests.flatMap(row => row.operations)).toHaveLength(41);
  const compiled = compileContracts({ catalog: runtime.catalog, manifests, rows: observed.rows });
  expect(compiled.issues).toEqual([]);
  expect(validateApiDocument(compiled.openApi)).toEqual([]);
  expect(compiled.permissions.map(row => [row.id, row.defaultRoles]).sort()).toEqual(actions.map(id => [id, []]).sort());
  const grant = (action, grantee, scope = 'household') => ({ id: action, action, scope, effect: 'allow', grantee });
  // An administrator holds the household's permissions by membership. A denial by name takes one away.
  const withhold = (...names) => runtime.policies.activate('home', runtime.policies.read('home').revision,
    { grants: [...['admin.enter', 'grants.change'].map(action => grant(action, { kind: 'role', id: 'admin' })),
      ...names.map(action => ({ ...grant(action, { kind: 'person', id: 'ada' }), id: 'withheld.' + action, effect: 'deny' }))] });
  withhold('access.policy.read');

  const app = request(capture.result);
  const as = (who, method, route, body) => { actor = who; const call = app[method](route); return body ? call.send(body) : call; };
  const valid = (method, route, response) => {
    const { schema } = compiled.openApi.paths[route][method].responses[response.status].content['application/json'];
    expect(validateApiPayload(schema, response.body, compiled.openApi), method + ' ' + route).toEqual([]);
    return response.body;
  };

  // Household policy: an administrator who is not denied it, never an ordinary member.
  await as(null, 'get', path).expect(401);
  await as('ada', 'get', path).expect(403);
  await as('ada', 'get', path + '/history').expect(403);
  await as('ada', 'head', path + '/history').expect(403);
  withhold();
  await as('pat', 'get', path).expect(403);
  // The read-only model sits behind the same permission, and each answer fits its declaration.
  const model = { '/model': '/model', '/operations': '/operations?query=thing', '/operations/{id}': '/operations/thing.list',
    '/history': '/history?kind=role&id=admin',
    '/permissions/{id}': '/permissions/thing.read', '/roles/{id}': '/roles/admin', '/principals/{kind}/{id}': '/principals/person/ada', '/coverage/{kind}/{id}': '/coverage/person/ada',
    '/permission-tree': '/permission-tree', '/operation-tree': '/operation-tree?channel=http&rows=1',
    '/search': '/search?query=thing', '/refusals': '/refusals?since=1d', '/system': '/system' };
  for (const [declared, route] of Object.entries(model)) {
    await as(null, 'get', path + route).expect(401);
    await as('pat', 'get', path + route).expect(403);
    const response = await as('ada', 'get', path + route).expect(200);
    expect(response.headers['cache-control']).toMatch(/no-store/);
    valid('get', path + declared, response);
    await as('ada', 'head', path + route).expect(200);
  }
  for (const route of ['/coverage/screen/den', '/coverage/service/agent', '/coverage/person/ada?targetType=device&targetId=phone']) {
    valid('get', path + '/coverage/{kind}/{id}', await as('ada', 'get', path + route).expect(200));
  }
  for (const route of ['/principals/screen/den', '/principals/service/agent']) valid('get', path + '/principals/{kind}/{id}', await as('ada', 'get', path + route).expect(200));
  valid('get', path + '/principals/{kind}/{id}', await as('ada', 'get', path + '/principals/person/ada?sources=branch').expect(200));
  valid('get', path + '/history', await as('ada', 'get', path + '/history?kind=person').expect(400));
  const responseSchema = route => compiled.openApi.paths[path + route].get.responses[200].content['application/json'].schema;
  const summary = (await as('ada', 'get', path + '/model').expect(200)).body;
  expect(summary.index.people.length).toBeGreaterThan(0);
  delete summary.index.people[0].roleCount;
  expect(validateApiPayload(responseSchema('/model'), summary, compiled.openApi)).not.toEqual([]);
  const changeRow = { kind: 'published', receipt: 'revision-1', at: 1, entities: [{ kind: 'role', id: 'reader', label: 'Reader' }],
    oldRevision: 0, newRevision: 1, actions: ['thing.read'], affectedCount: 0, sentence: 'Changed access for Reader (reader).' };
  const payload = { revision: 1, history: [changeRow] };
  expect(validateApiPayload(responseSchema('/history'), payload, compiled.openApi)).toEqual([]);
  delete changeRow.entities[0].label;
  expect(validateApiPayload(responseSchema('/history'), payload, compiled.openApi)).not.toEqual([]);
  const compact = { kind: 'person', id: 'ada', services: [{ serviceId: 'thing', operations: 1,
    branches: [{ via: { kind: 'role', id: 'admin', pattern: '*' }, permissions: [{ id: 'thing.read' }] }] }] };
  expect(validateApiPayload(responseSchema('/principals/{kind}/{id}'), compact, compiled.openApi)).toEqual([]);
  delete compact.services[0].branches[0].via;
  expect(validateApiPayload(responseSchema('/principals/{kind}/{id}'), compact, compiled.openApi)).not.toEqual([]);
  expect((await as('ada', 'get', path + '/permissions/access.policy.read').expect(404)).body).toEqual({ code: 'not_found' });
  withhold('access.policy.read');
  await as('ada', 'get', path + '/model').expect(403);
  withhold();
  const revision = valid('get', path, await as('ada', 'get', path).expect(200)).revision;
  await as('ada', 'head', path).expect(200);

  const change = { revision, candidate: { householdId: 'home', kind: 'restore', sourceRevision: revision } };
  await as('pat', 'post', path + '/preview', change).expect(403);
  proofAt = Date.now() - 86400000;
  await as('ada', 'post', path + '/preview', change).expect(403);
  proofAt = Date.now();
  valid('post', path + '/preview', await as('ada', 'post', path + '/preview', { ...change, revision: revision + 5 }).expect(409));
  await as('pat', 'post', path + '/activate', { revision, digest: 'unknown' }).expect(403);
  valid('post', path + '/activate', await as('ada', 'post', path + '/activate', { revision, digest: 'unknown' }).expect(409));
  expect(runtime.policies.read('home').revision).toBe(revision);

  // The access mode sits behind the same two permissions.
  await as(null, 'get', path + '/mode').expect(401);
  await as(null, 'post', path + '/mode', { mode: 'off' }).expect(401);
  await as('pat', 'get', path + '/mode').expect(403);
  await as('pat', 'post', path + '/mode', { mode: 'warn' }).expect(403);
  expect(modes).toEqual([]);
  valid('get', path + '/mode', await as('ada', 'get', path + '/mode').expect(200));
  valid('post', path + '/mode', await as('ada', 'post', path + '/mode', { mode: 'warn' }).expect(200));
  valid('post', path + '/mode', await as('ada', 'post', path + '/mode', { mode: 'enforce' }).expect(409));
  valid('post', path + '/mode', await as('ada', 'post', path + '/mode', { mode: 'on' }).expect(400));
  expect(modes).toEqual(['warn']);

  // Installation credentials: the installation owner, with an explicit grant.
  const issue = who => as(who, 'post', workloads + '/issue', { credentialId: 'den-agent' });
  await issue(null).expect(401);
  await issue('ola').expect(403);
  runtime.policies.activate(null, 0, { grants: ['ola', 'ada'].map(id => ({ ...grant('installation.workloads.write', { kind: 'account', id }, 'system'), id })) });
  await issue('ada').expect(403);
  installationOwner = false;
  await issue('ola').expect(403);
  installationOwner = true;
  proofAt = Date.now() - 86400000;
  await issue('ola').expect(403);
  proofAt = Date.now();
  current = false;
  await issue('ola').expect(403);
  current = true;
  const post = async (name, body, status = 200) => {
    const response = await as('ola', 'post', workloads + '/' + name, body).expect(status);
    return status === 200 ? valid('post', workloads + '/' + name, response) : response.text;
  };
  const issued = await post('issue', { credentialId: 'den-agent' });
  const verify = credential => registry.verify({ credential, usage: 'lens', originHouseholdId: 'home' });
  expect(await verify(issued.credential)).toMatchObject({ kind: 'service', id: 'agent' });
  const status = await post('metadata', { credentialId: 'den-agent' });
  expect(status).toMatchObject({ version: 1, revoked: false });
  expect(JSON.stringify(status)).not.toContain(issued.credential);
  await post('rotate', { credentialId: 'den-agent', expectedVersion: 4 }, 409);
  const rotated = await post('rotate', { credentialId: 'den-agent', expectedVersion: 1 });
  expect(await verify(issued.credential)).toBeNull();
  expect(await verify(rotated.credential)).toMatchObject({ version: 2 });
  expect(await post('revoke', { credentialId: 'den-agent', expectedVersion: 2 })).toMatchObject({ version: 3, revoked: true });
  expect(await verify(rotated.credential)).toBeNull();
  await post('rotate', { credentialId: 'den-agent', expectedVersion: 3 }, 403);
  await post('issue', { credentialId: 'den-phone' });
  const same = { credentialId: 'den-phone', expectedVersion: 1, expectedBindingRevision: 1, personId: 'pat' };
  expect((await post('bindOwner', same)).credential).toBeNull();
  const moved = await post('bindOwner', { ...same, personId: 'ada' });
  expect(moved.credential).toEqual(expect.any(String));
  await post('bindOwner', same, 409);

  // Screens: paired by the code they show, changed without pairing again.
  const key = () => generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  const ask = async publicKey => (await registry.requestPairing({ householdId: 'home', publicKey })).code;
  const look = [{ id: 'home', act: false }];
  expect(await post('screens', {})).toEqual({ areas: ['media', 'home', 'fitness', 'piano', 'school', 'emulator', 'party-games'], screens: [
    { id: 'den', name: 'Den screen', paired: false, credentialId: null, version: null, areas: [] },
    { id: 'hall', name: 'hall', paired: false, credentialId: null, version: null, areas: [] }] });
  const code = await ask(key());
  await post('pair', { screenId: 'attic', areas: look, code }, 400);
  for (const areas of [[], [{ id: 'finance', act: false }], [{ id: 'home' }], [...look, ...look], [{ id: 'constructor', act: true }], 'home']) {
    await post('pair', { screenId: 'den', areas, code }, 400);
  }
  await as('ada', 'post', workloads + '/pair', { screenId: 'den', areas: look, code }).expect(403);
  proofAt = Date.now() - 86400000;
  await post('pair', { screenId: 'den', areas: look, code }, 403);
  proofAt = Date.now();
  await post('pair', { screenId: 'den', areas: look, code: 'ZZZZZZZZ' }, 404);
  expect(await post('pair', { screenId: 'den', areas: look, code })).toMatchObject({ paired: true, version: 1, areas: look });
  await post('areas', { screenId: 'den', areas: look, expectedVersion: 7 }, 409);
  const use = [{ id: 'media', act: true }, { id: 'home', act: false }];
  expect(await post('areas', { screenId: 'den', areas: use, expectedVersion: 1 })).toMatchObject({ version: 2, areas: use });
  expect((await post('screens', {})).screens[0]).toMatchObject({ paired: true, version: 2, areas: use });
  // Pairing a replacement takes over the name. A revoked screen can be paired again.
  expect(await post('pair', { screenId: 'den', areas: look, code: await ask(key()) })).toMatchObject({ credentialId: 'screen.den', version: 3 });
  await post('revoke', { credentialId: 'screen.den', expectedVersion: 3 });
  expect((await post('screens', {})).screens[0]).toMatchObject({ paired: false });
  expect(await post('pair', { screenId: 'den', areas: look, code: await ask(key()) })).toMatchObject({ credentialId: 'screen.den.2', version: 1 });
});
