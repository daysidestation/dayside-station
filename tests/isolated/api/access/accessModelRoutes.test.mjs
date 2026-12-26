import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createLiveBrowserPolicy } from '#composition/access/liveBrowserPolicy.mjs';
import { accessModelAuthority } from '#composition/access/accessModelSources.mjs';
import { createAdminRecheck } from '#composition/starterLibrary.mjs';
import { liveBrowserAccess } from '#api/middleware/liveBrowserAccess.mjs';
import { permissionGate } from '#api/middleware/permissionGate.mjs';
import { tokenResolver } from '#api/middleware/tokenResolver.mjs';
import { signToken } from '#system/auth/jwt.mjs';
import { createAccessModel, createAccessModelRouter } from '../../../../__capabilities/iam/server/public.mjs';

// An invented household on the Admin parent as it is mounted without scoped sign-in
// and without installed contracts: the live browser policy, the permission gate, then Admin.
const profiles = {
  'adult-a': { household_id: 'home', birthyear: 1980, roles: ['sysadmin', 'admin'], type: 'owner' },
  'adult-b': { household_id: 'home', birthyear: 1982, roles: ['member'], type: 'family_member' },
};
const roles = { sysadmin: { apps: ['*'] }, admin: { apps: ['admin'] }, member: { apps: ['fitness'] } };
const permission = { id: 'thing.read', serviceId: 'thing', resourceType: 'router', scope: 'household', defaultRoles: ['admin', 'owner'],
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

function fixture(config, { networkRoles = [] } = {}) {
  const state = { config, sessions: [{ id: 'session-a', username: 'adult-a' }, { id: 'session-b', username: 'adult-b' }], built: 0 };
  const sessionStore = { list: () => state.sessions, isActive: id => state.sessions.some(row => row.id === id), touch() {} };
  const dataService = {
    system: { readStrictEntry: () => ({ found: !!state.config, value: state.config }), writeAtomic: () => true },
    household: { readStrictEntry: () => ({ found: true, value: { household_id: 'home', head: 'adult-a', users: Object.keys(profiles) } }) },
    user: { readStrictEntry: (_name, id) => ({ found: true, value: profiles[id] }) },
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
    model: async () => {
      state.built++;
      return createAccessModel({ ...inputs, mode: state.config?.warn === true ? 'warn' : 'off', liveState: state.config?.warn === true ? 'judged' : 'open' });
    },
    authorize: accessModelAuthority({
      checkAuthority: createAdminRecheck({ accounts: { getAccount: async id => profiles[id] ?? null }, sessions: sessionStore, roles }),
      householdId: 'home',
    }),
  }));
  // The older policy routes follow on the same parent and are reached as before.
  admin.get('/access', (req, res) => res.json({ older: true }));
  app.use('/admin', admin);
  const cookie = (sub, sid, claimed = profiles[sub].roles) => 'dayside_session='
    + signToken({ sub, hid: 'home', sid, roles: claimed }, 'fixture', { ...jwtConfig, expiresIn: '1h' });
  return { state, client: request(app), administrator: cookie('adult-a', 'session-a'), member: cookie('adult-b', 'session-b'),
    // A token that still claims a role the stored account no longer has.
    stale: cookie('adult-b', 'session-b', ['sysadmin']) };
}

const routes = ['/model', '/operations', '/operations?query=thing&limit=1', '/operations/thing.list', '/permissions/thing.read', '/roles/admin',
  '/principals/person/adult-a', '/principals/screen/screen-a', '/principals/service/thing-worker', '/search?query=thing'];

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
    expect(summary).toMatchObject({ mode, policyRevision: 1, counts: { people: 2, screens: 1, services: 1, roles: 3, permissions: 1, apis: 1, views: 1 }, invalid: 0 });
  });

  it('refuses a signed-in member and anybody not signed in, on every route, before the model is read', async () => {
    const { state, client, member, stale } = fixture(config);
    for (const route of routes) {
      expect([route, (await client.get('/admin/access' + route).set('Cookie', member)).status]).toEqual([route, 403]);
      expect([route, (await client.get('/admin/access' + route).set('Cookie', stale)).status]).toEqual([route, 403]);
      expect([route, (await client.get('/admin/access' + route)).status]).toEqual([route, 401]);
    }
    expect(state.built).toBe(0);
  });

  it('refuses the house network itself, even where it opens the rest of Admin', async () => {
    const { state, client } = fixture(config, { networkRoles: ['sysadmin'] });
    for (const route of routes) expect([route, (await client.get('/admin/access' + route)).status]).toEqual([route, 401]);
    expect(state.built).toBe(0);
  });

  it('refuses a session that has ended', async () => {
    const { state, client, administrator } = fixture(config);
    state.sessions = [];
    await client.get('/admin/access/model').set('Cookie', administrator).expect(401);
    expect(state.built).toBe(0);
  });
});

describe('the access model routes', () => {
  const on = { enabled: true, warn: true };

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
      .toEqual(['defaultRoles', 'effects', 'holders', 'id', 'operations', 'roles', 'scope', 'sensitive', 'serviceId']);
    expect(await get('/roles/admin')).toMatchObject({ id: 'admin', builtIn: true, direct: ['thing.read'], holders: [{ kind: 'person', id: 'adult-a' }] });
    expect(await get('/search?query=thing&kind=permission')).toEqual({ results: [{ kind: 'permission', id: 'thing.read', label: 'thing.read' }] });
  });

  it('answer 404 for an id nobody has, and leave the older routes on the parent alone', async () => {
    const { client, administrator, member } = fixture(on);
    for (const route of ['/operations/none', '/permissions/none', '/roles/none', '/principals/person/none', '/principals/role/admin']) {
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
    const decide = vi.fn(async ctx => ({ effect: ctx.actor.id === 'account-a' ? 'allow' : 'deny' }));
    const authorize = accessModelAuthority({
      scopedAuth: { routes: { enabledFor: () => true }, accessService: { authorize: decide } }, householdId: 'home',
      checkAuthority: () => { throw new Error('the older check has no say here'); },
    });
    const identity = id => ({ householdId: 'home', actor: { kind: 'account', id }, session: { id: 'session' } });
    expect(await authorize({ householdId: 'home', authIdentity: identity('account-a') })).toEqual({ allowed: true });
    expect(decide).toHaveBeenCalledWith(expect.objectContaining({ surface: 'browser' }), 'admin.enter', { type: 'app', id: 'admin', householdId: 'home' });
    expect(await authorize({ householdId: 'home', authIdentity: identity('account-b') })).toMatchObject({ allowed: false, status: 403 });
    expect(await authorize({ householdId: 'home' })).toMatchObject({ allowed: false, status: 401 });
    expect(await authorize({ householdId: 'home', authIdentity: { ...identity('account-a'), householdId: 'elsewhere' } })).toMatchObject({ allowed: false, status: 403 });
    expect(await authorize({ householdId: 'home', authIdentity: { householdId: 'home', actor: { kind: 'device', id: 'screen-a' }, session: { id: 's' } } }))
      .toMatchObject({ allowed: false, status: 401 });
  });
});
