import { readFileSync } from 'node:fs';
import Ajv2020 from 'ajv/dist/2020.js';
import yaml from 'js-yaml';
import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createLiveBrowserPolicy } from '#composition/access/liveBrowserPolicy.mjs';
import { accessModelAuthority, readContractManifests, uncheckedRoutes } from '#composition/access/accessModelSources.mjs';
import { createRefusalsReader } from '#composition/access/accessWarningReport.mjs';
import { createAdminRecheck } from '#composition/starterLibrary.mjs';
import { liveBrowserAccess } from '#api/middleware/liveBrowserAccess.mjs';
import { permissionGate } from '#api/middleware/permissionGate.mjs';
import { tokenResolver } from '#api/middleware/tokenResolver.mjs';
import { signToken } from '#system/auth/jwt.mjs';
import { createAccessModel, createAccessModelRouter } from '../../../../__capabilities/iam/server/public.mjs';

const { operations, components } = yaml.load(readFileSync('__capabilities/iam/api.contract.yml', 'utf8'));
function responseSchema(id) {
  const operation = operations.find(row => row.operationId === id);
  return new Ajv2020().addKeyword('components').compile({ components, ...operation.http.responses[200].content['application/json'].schema });
}
const validReport = responseSchema('iam.model.refusals');
const validModel = responseSchema('iam.model.model');

// An invented household on the Admin parent as it is mounted without scoped sign-in
// and without installed contracts: the live browser policy, the permission gate, then Admin.
const profiles = {
  'adult-a': { household_id: 'home', birthyear: 1980, roles: ['sysadmin', 'admin'], type: 'owner' },
  'adult-b': { household_id: 'home', birthyear: 1982, roles: ['member'], type: 'family_member' },
};
const roles = { sysadmin: { apps: ['*'] }, admin: { apps: ['admin'] }, member: { apps: ['fitness'] } };
const permission = { id: 'thing.read', label: 'Read things', serviceId: 'thing', resourceType: 'router', scope: 'household', defaultRoles: ['admin', 'owner'],
  sensitive: false, resolver: 'registered.dispatch', effects: ['read'] };
const inputs = {
  manifests: [{ owner: '__app_modules/thing', permissions: [permission], operations: [
    { operationId: 'thing.list', channel: 'http', operation: 'GET /api/v1/thing', variant: '', action: 'thing.read', access: 'protected' },
    { operationId: 'browser.thing', channel: 'spa', operation: '/thing', variant: '', action: 'thing.read', access: 'protected' },
  ] }],
  policy: { householdId: 'home', revision: 1, roles: [], assignments: [], groups: [],
    grants: [{ id: 'starter.admin.thing.read', action: 'thing.read', scope: 'household', effect: 'allow', grantee: { kind: 'role', id: 'admin' } }] },
  roster: { householdId: 'home', members: [
    { householdId: 'home', personId: 'adult-a', accountId: 'account-a', ageClass: 'adult', active: true, roles: ['member', 'admin'] },
    { householdId: 'home', personId: 'adult-b', accountId: 'account-b', ageClass: 'adult', active: true, roles: ['member'] },
  ] },
  screens: { paired: [{ id: 'screen-a', label: 'Screen A', areas: [{ id: 'thing', act: false }], opens: [{ operation: 'GET /api/v1/thing', area: 'thing', kind: 'view' }] }] },
  services: [{ id: 'thing-worker', name: 'Thing worker', source: 'services.mjs', live: { sends: [], hears: [] },
    calls: [{ entry: 'GET /thing', operation: 'GET /api/v1/thing', conditional: false }] }],
};

function fixture(config, { networkRoles = [], modelInputs = inputs } = {}) {
  const state = { config, profiles, sessions: [{ id: 'session-a', username: 'adult-a' }, { id: 'session-b', username: 'adult-b' }], built: 0, asked: 0,
    // The log store, as this household's server would ask it. Down, unless a test says otherwise.
    logStore: async () => { throw new Error('connect ECONNREFUSED'); } };
  const refusals = createRefusalsReader({ baseUrl: 'http://log-store.test', fetchImpl: (...args) => { state.asked++; return state.logStore(...args); },
    clock: () => Date.parse('2030-01-02T00:00:00Z'), operationIdOf: route => (route === 'GET /api/v1/thing' ? 'thing.list' : null) });
  const sessionStore = { list: () => state.sessions, isActive: id => state.sessions.some(row => row.id === id), touch() {} };
  const dataService = {
    system: { readStrictEntry: () => ({ found: !!state.config, value: state.config }), writeAtomic: () => true },
    household: { readStrictEntry: () => ({ found: true, value: { household_id: 'home', head: 'adult-a', users: Object.keys(profiles) } }) },
    user: { readStrictEntry: (_name, id) => ({ found: true, value: state.profiles[id] }) },
  };
  const policy = createLiveBrowserPolicy({ dataService, configService: { getAllHouseholdIds: () => ['home'] }, sessionStore });
  const jwtConfig = { issuer: 'dayside-station', algorithm: 'HS256' };
  const appRoutes = { admin: ['admin/*'] };
  const app = express();
  app.use((req, res, next) => { req.householdId = 'home'; req.roles = [...networkRoles]; next(); });
  app.use(tokenResolver({ jwtSecret: 'fixture', jwtConfig, sessionStore }));
  app.use(liveBrowserAccess({ policy, appRoutes }));
  app.use(permissionGate({ roles, appRoutes }));
  const admin = express.Router();
  admin.use('/access', createAccessModelRouter({
    refusals,
    model: async () => {
      state.built++;
      return createAccessModel({ ...modelInputs, mode: state.config?.warn === true ? 'warn' : 'off', liveState: state.config?.warn === true ? 'judged' : 'open' });
    },
    authorize: accessModelAuthority({
      checkAuthority: createAdminRecheck({ accounts: { getAccount: async id => state.profiles[id] ?? null }, sessions: sessionStore, roles }),
      householdId: 'home',
    }),
  }));
  // The older policy routes follow on the same parent and are reached as before.
  admin.get('/access', (req, res) => res.json({ older: true }));
  app.use('/admin', admin);
  const cookie = (sub, sid, claimed = profiles[sub].roles, expiresIn = '1h') => 'dayside_session='
    + signToken({ sub, hid: 'home', sid, roles: claimed }, 'fixture', { ...jwtConfig, expiresIn });
  return { state, client: request(app), administrator: cookie('adult-a', 'session-a'), member: cookie('adult-b', 'session-b'),
    // A token that still claims a role the stored account no longer has.
    stale: cookie('adult-b', 'session-b', ['sysadmin']),
    expired: cookie('adult-a', 'session-a', undefined, '-1s') };
}

const routes = ['/model', '/operations', '/operations?query=thing&limit=1', '/operations/thing.list', '/permissions/thing.read', '/roles/admin',
  '/principals/person/adult-a', '/principals/screen/screen-a', '/principals/service/thing-worker', '/search?query=thing',
  '/coverage/person/adult-a', '/coverage/screen/screen-a', '/coverage/service/thing-worker?targetType=device&targetId=a',
  '/system', '/refusals', '/refusals?since=3d&callerKind=person&callerId=adult-b', '/refusals?role=admin',
  '/permission-tree', '/operation-tree', '/operation-tree?channel=spa&query=thing', '/operation-tree?rows=1&group=services&service=thing'];

it('pages variant owners only for the administrator', async () => {
  const manifest = inputs.manifests[0];
  const operations = Array.from({ length: 1001 }, (_, i) => ({ ...manifest.operations[0], variant: String(i) }));
  const { client, administrator, member } = fixture({ enabled: true }, {
    modelInputs: { ...inputs, manifests: [{ ...manifest, operations }] },
  });
  const path = '/admin/access/operation-tree?rows=1&offset=1000';
  const denied = await client.get(path).set('Cookie', member).expect(403);
  expect(denied.text).not.toContain(manifest.owner);
  const response = await client.get(path).set('Cookie', administrator).expect(200);
  expect(response.body).toMatchObject({ total: 1001, items: [{ id: 'thing.list~1000', owner: manifest.owner }] });
});

it('opts into compact person sources only for the exact branch query', async () => {
  const { client, administrator, member } = fixture({ enabled: true });
  const path = '/admin/access/principals/person/adult-a';
  const get = async query => (await client.get(path + query).set('Cookie', administrator).expect(200)).body;
  const flat = await get('');
  expect(await get('?sources=other')).toEqual(flat);
  const grouped = await get('?sources=branch');
  const [{ via }] = flat.services[0].permissions;
  expect(grouped.services).toEqual([{ serviceId: 'thing', operations: 2, branches: [{ via, permissions: [{ id: 'thing.read' }] }] }]);
  await client.get(path + '?sources=branch').set('Cookie', member).expect(403);
});

describe.each([
  ['the switch on and warnings off', { enabled: true, warn: false }, 'off'],
  ['the switch on and warnings on', { enabled: true, warn: true }, 'warn'],
  ['the switch off and warnings on', { enabled: false, warn: true }, 'warn'],
  ['no switch saved', null, 'off'],
])('the access model with %s', (_name, config, mode) => {
  it('answers an administrator on every route, with nothing cached', async () => {
    const { client, administrator } = fixture(config);
    for (const route of routes) {
      const response = await client.get('/admin/access' + route).set('Cookie', administrator);
      expect([route, response.status]).toEqual([route, 200]);
      expect(response.headers['cache-control']).toBe('no-store');
    }
    const summary = (await client.get('/admin/access/model').set('Cookie', administrator)).body;
    expect(validModel(summary), JSON.stringify(validModel.errors)).toBe(true);
    expect(validModel({ ...summary, unchecked: { ...summary.unchecked, withoutRuleRoutes: [{ path: '/x' }] } })).toBe(false);
    expect(summary).toMatchObject({ mode, policyRevision: 1, counts: { people: 2, screens: 1, services: 1, roles: 3, permissions: 1, apis: 1, views: 1 }, invalid: 0 });
  });

  it('refuses a signed-in member and anybody not signed in, on every route, before the model is read', async () => {
    const { state, client, member, stale } = fixture(config);
    for (const route of routes) {
      expect([route, (await client.get('/admin/access' + route).set('Cookie', member)).status]).toEqual([route, 403]);
      expect([route, (await client.get('/admin/access' + route).set('Cookie', stale)).status]).toEqual([route, 403]);
      expect([route, (await client.get('/admin/access' + route)).status]).toEqual([route, 401]);
    }
    expect([state.built, state.asked]).toEqual([0, 0]);
  });

  it('refuses the house network itself, even where it opens the rest of Admin', async () => {
    const { state, client } = fixture(config, { networkRoles: ['sysadmin'] });
    for (const route of routes) expect([route, (await client.get('/admin/access' + route)).status]).toEqual([route, 401]);
    expect([state.built, state.asked]).toEqual([0, 0]);
  });

  it('says so when the log store cannot be reached, and every other route still answers', async () => {
    const { state, client, administrator } = fixture(config);
    const response = await client.get('/admin/access/refusals?since=3d').set('Cookie', administrator);
    expect([response.status, response.headers['cache-control']]).toEqual([200, 'no-store']);
    expect(response.body).toEqual({ available: false, reason: 'log_store_unreachable', since: '3d',
      total: 0, refusals: 0, kinds: [], callers: [], routes: [], notJudged: null });
    expect(state.asked).toBe(1);
    await client.get('/admin/access/model').set('Cookie', administrator).expect(200);
  });

  it('refuses a session that has ended', async () => {
    const { state, client, administrator } = fixture(config);
    state.sessions = [];
    await client.get('/admin/access/model').set('Cookie', administrator).expect(401);
    expect(state.built).toBe(0);
  });

  it('IF11.4: refuses an expired token on every route, before the model is read', async () => {
    const { state, client, expired } = fixture(config);
    for (const route of routes) expect([route, (await client.get('/admin/access' + route).set('Cookie', expired)).status]).toEqual([route, 401]);
    expect([state.built, state.asked]).toEqual([0, 0]);
  });

  it('IF11.4: a role removed while the session is open is refused on the next request', async () => {
    const { state, client, administrator } = fixture(config);
    await client.get('/admin/access/model').set('Cookie', administrator).expect(200);
    state.profiles = { ...profiles, 'adult-a': { ...profiles['adult-a'], roles: ['member'], type: 'family_member' } };
    await client.get('/admin/access/model').set('Cookie', administrator).expect(403);
    expect(state.built).toBe(1);
  });
});

describe('the access model routes', () => {
  it('IF11.4: a refusal made before the router is reached is not cached either', async () => {
    const { state, client, member, expired } = fixture({ enabled: true });
    for (const [cookie, status] of [[member, 403], [expired, 401], [null, 401]]) {
      const call = client.get('/admin/access/model');
      const response = await (cookie ? call.set('Cookie', cookie) : call);
      expect([response.status, response.headers['cache-control']]).toEqual([status, 'private, no-store']);
    }
    expect(state.built).toBe(0);
  });

  const on = { enabled: true, warn: true };

  it('returns the lookup condition in both directions and checks it in the published response schemas', async () => {
    const manifests = readContractManifests(['__capabilities/device-dispatch']);
    const { client, administrator } = fixture(on, { modelInputs: { ...inputs, manifests } });
    const get = async path => (await client.get('/admin/access' + path).set('Cookie', administrator).expect(200)).body;
    const tap = { id: 'nfc.taps', alsoNeeds: ['nfc.tags.read'], additionalActionConditions: { 'nfc.tags.read': 'tag_lookup' } };
    for (const [path, endpoint, field] of [
      ['/operations?query=nfc.taps', 'operations', 'items'],
      ['/operations/nfc.taps', 'operation', null],
      ['/permissions/nfc.taps.submit', 'permission', 'operations'],
      ['/permissions/nfc.tags.read', 'permission', 'alsoNeededFor'],
      ['/operation-tree?rows=1', 'operationTree', 'items'],
    ]) {
      const body = await get(path);
      const row = field ? body[field].find(entry => entry.id === tap.id) : body;
      expect(row).toMatchObject(tap);
      const validate = responseSchema('iam.model.' + endpoint);
      expect(validate(body)).toBe(true);
      row.additionalActionConditions = { 'fixture.read': 'fixture_condition' };
      expect(validate(body)).toBe(true);
      for (const malformed of [null, [], {}, { '': 'tag_lookup' }, { 'fixture.read': true }, { 'fixture.read': '' },
        { 'fixture.read': 'x'.repeat(500) }, { ['x'.repeat(500)]: 'lookup' }]) {
        row.additionalActionConditions = malformed;
        expect(validate(body)).toBe(false);
      }
    }
    const tree = await get('/permission-tree');
    const row = tree.permissions.find(entry => entry.id === 'nfc.taps.submit');
    expect(row).toMatchObject({ extra: 0, conditionalExtra: 1 });
    const validate = responseSchema('iam.model.permissionTree');
    expect(validate(tree)).toBe(true);
    row.conditionalExtra = -1;
    expect(validate(tree)).toBe(false);
  });

  it('shows the read and entry requirements of one variant and links back from each without duplicating it', async () => {
    const entry = { operationId: 'thing.edit', channel: 'http', operation: 'POST /api/v1/admin/thing',
      variant: 'map', action: 'thing.map', access: 'protected', additionalActions: ['thing.read'] };
    const modelInputs = { ...inputs, alsoNeeds: () => ['admin.enter'], manifests: [{
      owner: '__app_modules/thing', operations: [entry],
      permissions: [permission, { ...permission, id: 'thing.map' }, { ...permission, id: 'admin.enter' }],
    }] };
    const { client, administrator } = fixture(on, { modelInputs });
    const get = async path => (await client.get('/admin/access' + path).set('Cookie', administrator).expect(200)).body;
    const detail = await get('/operations/thing.edit~map');
    expect(detail.alsoNeeds.toSorted()).toEqual(['admin.enter', 'thing.read']);
    expect(responseSchema('iam.model.operation')(detail)).toBe(true);
    const validPermission = responseSchema('iam.model.permission');
    for (const permissionId of ['thing.read', 'admin.enter']) {
      const reverse = await get('/permissions/' + permissionId);
      expect(reverse.operations).toEqual([]);
      expect(reverse.alsoNeededFor).toMatchObject([{ id: 'thing.edit~map', action: 'thing.map' }]);
      expect(validPermission(reverse)).toBe(true);
      expect(validPermission({ ...reverse, alsoNeededFor: [{ id: 'incomplete' }] })).toBe(false);
      expect(validPermission({ ...reverse, alsoNeededFor: undefined })).toBe(false);
    }
    expect((await get('/operations')).total).toBe(1);
  });

  it('return the shapes the Access view reads', async () => {
    const { client, administrator } = fixture(on);
    const get = async path => (await client.get('/admin/access' + path).set('Cookie', administrator).expect(200)).body;
    expect(await get('/operations?channel=spa')).toEqual({ total: 1, items: [
      { id: 'browser.thing', channel: 'spa', operation: '/thing', serviceId: 'thing', action: 'thing.read', access: 'protected' }] });
    expect(await get('/operations/thing.list')).toMatchObject({
      id: 'thing.list', permission: { id: 'thing.read', serviceId: 'thing', sensitive: false }, alsoNeeds: [],
      callers: {
        people: [{ id: 'adult-a', via: { kind: 'role', id: 'admin' } }],
        screens: [{ id: 'screen-a', via: { area: 'thing', kind: 'view' } }],
        services: [{ id: 'thing-worker', via: { entry: 'GET /thing' } }],
      },
    });
    expect(Object.keys(await get('/permissions/thing.read')).sort())
      .toEqual(['alsoNeededFor', 'conditions', 'defaultRoles', 'effects', 'holders', 'id', 'label', 'operations', 'path', 'roles', 'scope', 'sensitive', 'serviceId']);
    expect(await get('/roles/admin')).toMatchObject({ id: 'admin', builtIn: true, direct: ['thing.read'], holders: [{ kind: 'person', id: 'adult-a' }],
      patterns: [{ pattern: '*', without: 'owner-only', label: '* (without owner-only actions)', from: 'admin', inherited: false }],
      covers: { total: 1, apps: [{ serviceId: 'thing', count: 1, of: 1 }] } });
    // What runs without a person: read-only, with the harness roles marked as a test installation's.
    const system = await get('/system');
    expect(Object.keys(system).sort()).toEqual(['harnessRoles', 'jobs', 'readOnly', 'services']);
    expect(system).toMatchObject({ readOnly: true, services: [{ id: 'thing-worker', calls: [{ entry: 'GET /thing' }] }] });
    expect(system.harnessRoles.map(row => row.id)).toEqual(['oculusDei', 'spiritusDei', 'manusDei', 'incarnatioDei', 'angelusDei', 'tempusDei', 'verbumDei', 'opusDei']);
    expect(system.harnessRoles.every(row => row.testInstallationOnly === true && row.grantable === false && row.meaning.length > 10)).toBe(true);
    expect(await get('/search?query=thing&kind=permission')).toEqual({ results: [{ kind: 'permission', id: 'thing.read', label: 'thing.read' }], total: 1 });
    expect(await get('/search?query=thing&kind=permission&offset=1')).toEqual({ results: [], total: 1 });
  });

  it('say what enforcement would refuse, for the whole house and for one caller, operation or permission', async () => {
    const { state, client, administrator } = fixture(on);
    const line = (event, at, data) => JSON.stringify({ _msg: event, _time: at, 'context.source': 'backend',
      ...Object.fromEntries(Object.entries(data).map(([name, value]) => ['data.' + name, String(value)])) });
    const refused = { route: 'GET /api/v1/thing', permission: 'thing.read', reason: 'not_permitted', callerKind: 'person', callerId: 'adult-b', roles: 'member' };
    state.logStore = async (_url, { body }) => ({ ok: true, text: async () => (body.get('query').includes('2030-01-01T00:00:00.000Z,') ? [
      line('iam.warning.would_refuse', '2030-01-01T10:00:00Z', { ...refused, operationId: 'thing.list', policyRevision: 1, count: 1 }),
      line('iam.warning.repeated', '2030-01-01T10:10:00Z', { ...refused, operationId: 'thing.list', policyRevision: 2, count: 4, total: 5 }),
      // From before warnings said for whom: the older caller label, and no operation id.
      line('iam.warning.would_refuse', '2030-01-01T11:00:00Z', { route: 'GET /api/v1/thing', reason: 'not_open_to_this_screen', caller: 'screen', device: 'screen-a', count: 1 }),
      line('iam.warning.unchecked', '2030-01-01T11:10:00Z', { route: 'POST /api/v1/thing/pair', reason: 'route_check', count: 2, total: 2 }),
      line('iam.warning.unchecked', '2030-01-01T11:10:00Z', { count: 1, total: 1, reason: 'missed_start' }),
      line('iam.warning.summary', '2030-01-01T11:10:00Z', { checked: 40, wouldRefuse: 6, unchecked: 3, failed: 0, alreadyRefused: 7, live: 'on', policyRevision: 2,
        alreadyRefused401: '1', alreadyRefused403: 2, alreadyRefused409: 3, alreadyRefusedOther4xx: 1, alreadyRefused5xx: 0,
        alreadyRefusedRoutes: JSON.stringify([{ id: 'thing.list', method: 'GET', path: '/api/v1/thing', count: 5 }]) }),
    ].join('\n') : '') });
    const get = async query => (await client.get('/admin/access/refusals' + query).set('Cookie', administrator).expect(200)).body;
    const all = await get('');
    expect(validReport(all)).toBe(true);
    const counts = { http401: 1, http403: 2, http409: 3, other4xx: 1, http5xx: 0 };
    expect(all.notJudged.alreadyRefusedByStatus).toEqual(counts);
    expect(validReport({ ...all, notJudged: { ...all.notJudged, alreadyRefusedByStatus: { ...counts, http409: -1 } } })).toBe(false);
    const scoped = await get('?permission=thing.read');
    expect(scoped.notJudged.alreadyRefusedByStatus).toBeNull();
    expect(validReport(scoped)).toBe(true);
    expect(validReport({ ...all, notJudged: { ...all.notJudged, failedRoutes: [{ count: -1 }] } })).toBe(false);
    expect(validReport({ ...all, classTotals: undefined })).toBe(false);
    expect(validReport({ ...all, kinds: [{ ...all.kinds[0], classification: 'made_up' }] })).toBe(false);
    expect(all).toMatchObject({ available: true, since: '24h', from: '2030-01-01T00:00:00.000Z', until: '2030-01-02T00:00:00.000Z', total: 2, refusals: 6,
      callers: [{ callerKind: 'person', callerId: 'adult-b', count: 5, kinds: 1 }, { callerKind: 'screen', callerId: 'screen-a', count: 1, kinds: 1 }],
      routes: [{ route: 'GET /api/v1/thing', operationId: 'thing.list', count: 6, kinds: 2 }],
      notJudged: { checked: 40, unchecked: 3, alreadyRefused: 7, failed: 0, live: 'on', complete: true,
        alreadyRefusedRoutes: [{ id: 'thing.list', method: 'GET', path: '/api/v1/thing', count: 5 }], alreadyRefusedUnlisted: 2,
        failedRoutes: [], failedUnlisted: 0,
        uncheckedRoutes: [{ route: 'POST /api/v1/thing/pair', operationId: null, reason: 'route_check', count: 2 },
          { route: null, operationId: null, reason: 'missed_start', count: 1 }] } });
    const detail = structuredClone(all);
    for (const reason of ['route_check', 'connection_check', 'missed_start', 'unknown', null]) {
      detail.notJudged.uncheckedRoutes[0].reason = reason;
      expect(validReport(detail)).toBe(true);
    }
    detail.notJudged.uncheckedRoutes[0].reason = 'anything-else';
    expect(validReport(detail)).toBe(false);
    expect(all.kinds[0]).toEqual({ count: 5, callerKind: 'person', callerId: 'adult-b', roles: 'member', route: 'GET /api/v1/thing', operationId: 'thing.list',
      permission: 'thing.read', reason: 'not_permitted', screenArea: null, needs: null, apps: [], claimedDevices: [], policyRevision: 2,
      classification: 'real_refusal', nextStep: expect.stringMatching(/review/i),
      firstSeen: '2030-01-01T10:00:00.000Z', lastSeen: '2030-01-01T10:10:00.000Z' });
    // Each id is the one the model's own pages answer to.
    await client.get('/admin/access/principals/person/' + all.kinds[0].callerId).set('Cookie', administrator).expect(200);
    await client.get('/admin/access/operations/' + all.kinds[0].operationId).set('Cookie', administrator).expect(200);
    expect((await get('?callerKind=screen&callerId=screen-a')).kinds.map(row => row.reason)).toEqual(['not_open_to_this_screen']);
    expect((await get('?operation=thing.list')).total).toBe(2);
    expect((await get('?permission=thing.read')).kinds.map(row => row.callerId)).toEqual(['adult-b']);
    const empty = await get('?callerKind=service&callerId=thing-worker');
    expect(empty).toMatchObject({ available: true, total: 0, kinds: [], notJudged: { checked: 40 } });
    expect(validReport(empty)).toBe(true);
    expect(empty.classTotals.map(row => [row.kinds, row.count])).toEqual([[0, 0], [0, 0], [0, 0], [0, 0]]);
    expect((await get('?limit=1'))).toMatchObject({ total: 2, kinds: [{ callerId: 'adult-b' }], classTotals: all.classTotals });
    expect(all.classTotals).toContainEqual({ classification: 'real_refusal', kinds: 2, count: 6 });
    expect((await get('?permission=thing.read')).classTotals).toContainEqual({ classification: 'real_refusal', kinds: 1, count: 5 });
    for (const query of ['?since=forever', '?since=30d', '?callerKind=role']) {
      await client.get('/admin/access/refusals' + query).set('Cookie', administrator).expect(400);
    }
  });

  it('selects current role holders before counting, including a group and a paired screen, and shares only the raw events', async () => {
    const policy = { ...inputs.policy, roles: [{ id: 'teacher', name: 'Teacher', direct: ['thing.read'], parents: [] }],
      groups: [{ id: 'helpers', personIds: ['adult-b'] }],
      assignments: [['group', 'helpers'], ['device', 'screen-a'], ['device', 'unpaired']].map(([kind, id]) =>
        ({ id: 'assignment-' + id, roleId: 'teacher', subject: { kind, id }, resource: null })) };
    const row = (callerKind, callerId, count, roles) => ({ at: 1000, callerKind, callerId, count, roles,
      route: 'GET /api/v1/thing', operationId: 'thing.list', permission: 'thing.read', reason: 'not_permitted' });
    const read = vi.fn(async () => ({ rows: [
      row('person', 'adult-a', 9, 'teacher'), row('service', 'adult-b', 8), row('screen', 'unpaired', 7),
      row('person', 'adult-b', 3, 'member'), row('screen', 'screen-a', 2), row('person', 'screen-a', 1),
    ], summaries: [{ at: 1000, checked: 50 }] }));
    const app = express();
    let screens = inputs.screens;
    app.use(createAccessModelRouter({ model: () => createAccessModel({ ...inputs, policy, screens }),
      authorize: () => ({ allowed: true }), refusals: createRefusalsReader({ source: { read } }) }));
    const get = async query => {
      const { body } = await request(app).get('/refusals' + query).expect(200);
      expect(validReport(body), JSON.stringify(validReport.errors)).toBe(true);
      return body;
    };
    const all = await get('');
    const selected = await get('?role=teacher&limit=1');
    expect(selected).toMatchObject({ total: 2, refusals: 5, kinds: [{ callerKind: 'person', callerId: 'adult-b' }],
      routes: [{ count: 5, kinds: 2 }], notJudged: all.notJudged });
    expect(selected.classTotals.reduce((sum, item) => sum + item.count, 0)).toBe(5);
    expect((await get('?role=teacher&operation=thing.list&permission=thing.read&callerKind=screen')).callers)
      .toEqual([{ callerKind: 'screen', callerId: 'screen-a', count: 2, kinds: 1 }]);
    for (const query of ['role=owner', 'role=teacher&callerId=adult-a', 'role=teacher&operation=other', 'role=teacher&permission=other']) {
      expect(await get('?' + query)).toMatchObject({ total: 0, refusals: 0, kinds: [], callers: [], routes: [] });
    }
    expect((await get('?role=admin')).callers).toEqual([{ callerKind: 'person', callerId: 'adult-a', count: 9, kinds: 1 }]);
    policy.groups[0].personIds = [];
    expect((await get('?role=teacher')).refusals).toBe(2);
    screens = null;
    await request(app).get('/refusals?role=teacher').expect(503, { code: 'access_model_unavailable' });
    expect((await get('?role=admin')).refusals).toBe(9);
    expect(await get('')).toEqual(all);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('counts only current active people in this household group before limit, even with cached log rows', async () => {
    const group = { id: 'policy.helpers', personIds: ['adult-b', 'removed', 'foreign', 'unverified'] };
    const roster = { ...inputs.roster, members: [...inputs.roster.members,
      { householdId: 'home', personId: 'removed', active: false }, { householdId: 'home', personId: 'unverified' },
      { householdId: 'other', personId: 'foreign', active: true }] };
    const policy = { ...inputs.policy, groups: [group] };
    const row = (callerKind, callerId, count, route = 'GET /api/v1/thing') => ({ at: 1000, callerKind, callerId, count, route,
      permission: 'thing.read', reason: 'not_permitted' });
    const read = vi.fn(async () => ({ rows: [
      row('person', 'adult-a', 9), row('service', 'adult-b', 8), row('screen', 'adult-b', 7), row('person', 'removed', 6),
      row('person', 'foreign', 5), row('person', 'unverified', 4), row('person', 'adult-b', 3), row('person', 'adult-b', 2, 'GET /api/v1/other'),
    ], summaries: [{ at: 1000, checked: 50 }] }));
    const app = express();
    let cached;
    const model = ({ fresh } = {}) => {
      if (fresh || !cached) cached = createAccessModel({ ...inputs, policy: structuredClone(policy), roster, screens: null });
      return cached;
    };
    app.use(createAccessModelRouter({ model,
      authorize: () => ({ allowed: true }), refusals: createRefusalsReader({ source: { read } }) }));
    const get = async query => {
      const { body } = await request(app).get('/refusals?group=policy.helpers' + query).expect(200);
      expect(validReport(body), JSON.stringify(validReport.errors)).toBe(true);
      return body;
    };
    const answer = await get('&limit=1');
    expect(answer).toMatchObject({ total: 2, refusals: 5, kinds: [{ callerId: 'adult-b' }],
      callers: [{ callerKind: 'person', callerId: 'adult-b', count: 5, kinds: 2 }], notJudged: { checked: 50 } });
    expect(answer.classTotals.reduce((sum, item) => sum + item.count, 0)).toBe(5);
    expect((await get('&callerKind=screen')).total).toBe(0);
    expect((await get('&permission=other')).total).toBe(0);
    group.personIds = [];
    expect(await get('')).toMatchObject({ total: 0, refusals: 0, kinds: [], callers: [], routes: [], notJudged: answer.notJudged });
    group.personIds = ['adult-a'];
    expect((await get('')).refusals).toBe(9);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('rejects an unusable group filter without reading the log or falling back to the household', async () => {
    const refusals = vi.fn();
    let source = inputs;
    const app = express();
    let allowed = false;
    app.use(createAccessModelRouter({ model: () => createAccessModel(source), authorize: () => ({ allowed }), refusals }));
    await request(app).get('/refusals?group=unknown').expect(403);
    allowed = true;
    for (const value of ['', '%20', 'a&group=b', 'a&role=member', 'bad%2Fid', 'a'.repeat(123)]) {
      await request(app).get('/refusals?group=' + value).expect(400, { code: 'invalid_group' });
    }
    await request(app).get('/refusals?group[]=helpers').expect(400, { code: 'invalid_group' });
    await request(app).get('/refusals?group[id]=helpers').expect(400, { code: 'invalid_group' });
    await request(app).get('/refusals?role[]=admin').expect(400, { code: 'invalid_role' });
    for (const [method, id] of [['get', 'iam.model.refusals'], ['head', 'iam.model.refusals.head']]) {
      await request(app)[method]('/refusals?group=unknown').expect(404);
      const { parameters } = operations.find(row => row.operationId === id).http;
      expect(parameters).toContainEqual(expect.objectContaining({ name: 'group', in: 'query', required: false }));
    }
    for (const missing of ['roster', 'policy']) {
      source = { ...inputs, [missing]: null };
      await request(app).get('/refusals?group=helpers').expect(503, { code: 'access_model_unavailable' });
    }
    expect(refusals).not.toHaveBeenCalled();
  });

  it('never widens an invalid, unknown or unavailable role scope to the whole house', async () => {
    const refusals = vi.fn();
    const app = express();
    let source = inputs;
    app.use(createAccessModelRouter({ model: () => createAccessModel(source), authorize: () => ({ allowed: true }), refusals }));
    for (const query of ['', '%20', 'member&role=admin', 'a'.repeat(201)]) {
      await request(app).get('/refusals?role=' + query).expect(400, { code: 'invalid_role' });
    }
    for (const [method, id] of [['get', 'iam.model.refusals'], ['head', 'iam.model.refusals.head']]) {
      const { parameters, responses } = operations.find(row => row.operationId === id).http;
      expect(parameters).toContainEqual({ name: 'role', in: 'query', required: false, schema: { type: 'string', minLength: 1, maxLength: 200 } });
      expect(responses[404]).toBeDefined();
      await request(app)[method]('/refusals?role=unknown').expect(404);
    }
    for (const missing of ['roster', 'policy']) {
      source = { ...inputs, [missing]: null };
      await request(app).get('/refusals?role=member').expect(503, { code: 'access_model_unavailable' });
    }
    expect(refusals).not.toHaveBeenCalled();
  });

  it('with no log store set up, or a report that breaks, the answer still says why', async () => {
    const app = express();
    const authorize = async () => ({ allowed: true });
    app.use('/none', createAccessModelRouter({ model: async () => ({}), authorize }));
    app.use('/unset', createAccessModelRouter({ model: async () => ({}), authorize, refusals: createRefusalsReader({ baseUrl: null }) }));
    app.use('/broken', createAccessModelRouter({ model: async () => ({}), authorize, refusals: async () => { throw new Error('broken'); } }));
    expect((await request(app).get('/none/refusals').expect(200)).body).toMatchObject({ available: false, reason: 'log_store_not_configured', kinds: [] });
    const unavailable = (await request(app).get('/unset/refusals').expect(200)).body;
    expect(unavailable).toMatchObject({ available: false, reason: 'log_store_not_configured', kinds: [] });
    expect(validReport(unavailable)).toBe(true);
    expect((await request(app).get('/broken/refusals').expect(200)).body).toMatchObject({ available: false, reason: 'report_failed', kinds: [] });
  });

  it('answer 404 for an id nobody has, and leave the older routes on the parent alone', async () => {
    const { client, administrator, member } = fixture(on);
    for (const route of ['/coverage/person/none', '/coverage/role/admin', '/operations/none', '/permissions/none', '/roles/none', '/principals/person/none', '/principals/role/admin']) {
      const response = await client.get('/admin/access' + route).set('Cookie', administrator);
      expect([route, response.status, response.body]).toEqual([route, 404, { code: 'not_found' }]);
    }
    expect((await client.get('/admin/access').set('Cookie', administrator)).body).toEqual({ older: true });
    await client.post('/admin/access/model').set('Cookie', administrator).expect(404);
    await client.get('/admin/access').set('Cookie', member).expect(403);
  });

  it('a model that cannot be built answers 503 and breaks nothing else', async () => {
    const logger = { error: vi.fn() };
    const app = express();
    app.use('/access', createAccessModelRouter({ model: async () => { throw new Error('unreadable'); }, authorize: async () => ({ allowed: true }), logger }));
    app.get('/other', (req, res) => res.sendStatus(204));
    const response = await request(app).get('/access/model');
    expect([response.status, response.body, response.headers['cache-control']]).toEqual([503, { code: 'access_model_unavailable' }, 'no-store']);
    expect(logger.error).toHaveBeenCalledWith('access.model.unavailable', { error: 'unreadable' });
    await request(app).get('/other').expect(204);
  });

  it('an administrator of another household is refused', async () => {
    const authorize = accessModelAuthority({ checkAuthority: async () => ({ allowed: true }), householdId: 'home' });
    expect(await authorize({ householdId: 'elsewhere', user: { sub: 'adult-a' } })).toEqual({ allowed: false, status: 403, code: 'forbidden' });
    expect(await authorize({ householdId: 'home', user: { sub: 'adult-a' } })).toEqual({ allowed: true });
    expect(await authorize({ householdId: 'home' })).toEqual({ allowed: false, status: 401, code: 'login_required' });
  });

  it('with scoped sign-in, asks the access rules for the Admin door each time', async () => {
    let current = true;
    const decide = vi.fn(async ctx => ({ effect: ctx.actor.id === 'account-a' ? 'allow' : 'deny' }));
    const authorize = accessModelAuthority({
      scopedAuth: { routes: { enabledFor: () => true, isCurrent: () => current }, accessService: { authorize: decide },
        sessionStore: { resolve: ({ sid }) => sid === 'session' } }, householdId: 'home',
      checkAuthority: () => { throw new Error('the older check has no say here'); },
    });
    const identity = id => ({ householdId: 'home', actor: { kind: 'account', id }, session: { id: 'session' } });
    expect(await authorize({ householdId: 'home', authIdentity: identity('account-a') })).toEqual({ allowed: true });
    expect(decide).toHaveBeenCalledWith(expect.objectContaining({ surface: 'browser' }), 'admin.enter', { type: 'app', id: 'admin', householdId: 'home' });
    expect(await authorize({ householdId: 'home', authIdentity: { ...identity('account-a'), session: { id: 'revoked' } } }))
      .toMatchObject({ allowed: false, status: 401 });
    current = false;
    expect(await authorize({ householdId: 'home', authIdentity: identity('account-a') })).toMatchObject({ allowed: false, status: 401 });
    current = true;
    expect(await authorize({ householdId: 'home', authIdentity: identity('account-b') })).toMatchObject({ allowed: false, status: 403 });
    expect(await authorize({ householdId: 'home' })).toMatchObject({ allowed: false, status: 401 });
    expect(await authorize({ householdId: 'home', authIdentity: { ...identity('account-a'), householdId: 'elsewhere' } })).toMatchObject({ allowed: false, status: 403 });
    expect(await authorize({ householdId: 'home', authIdentity: { householdId: 'home', actor: { kind: 'device', id: 'screen-a' }, session: { id: 's' } } }))
      .toMatchObject({ allowed: false, status: 401 });
  });
});

it('guards each survey page and enumerates routes and selectors beyond both summary caps', async () => {
  const prefix = { surfaceId: 'unattributed-http', channel: 'http', owner: 'fixture', unboundTerminal: true };
  const mounted = Array.from({ length: 103 }, (_, i) => ({ ...prefix, operation: 'POST /prefix/' + i }));
  mounted[0].variants = Array.from({ length: 102 }, (_, i) => 'v' + i);
  const unchecked = uncheckedRoutes({ mounted, opaque: [], routes: new Map() }, null, []);
  const { client, administrator, member } = fixture({ enabled: true }, { modelInputs: { ...inputs, unchecked } });
  const get = path => client.get('/admin/access/' + path).set('Cookie', administrator).expect(200);
  const summary = (await get('model')).body;
  expect(validModel(summary)).toBe(true);
  expect(summary.unchecked).toMatchObject({ undeclared: 103, discrepancyCount: 204 });
  expect(summary.unchecked.undeclaredRoutes).toHaveLength(100);
  expect(summary.unchecked.undeclaredRoutes[0].selectors).toHaveLength(100);
  const path = 'operation-tree?survey=1&offset=';
  await client.get('/admin/access/' + path + 100).set('Cookie', member).expect(403);
  await client.get('/admin/access/' + path + 100).expect(401);
  const validate = responseSchema('iam.model.operationTree');
  const rows = [];
  for (const offset of [0, 100, 200]) {
    const { body } = await get(path + offset);
    expect(validate(body)).toBe(true);
    expect(body).toMatchObject({ total: 204, offset });
    rows.push(...body.discrepancies);
  }
  expect(new Set(rows.map(row => row.operation + '~' + row.variant)).size).toBe(204);
  expect(rows.every(row => !row.id && row.causes.includes('unboundTerminal'))).toBe(true);
});
