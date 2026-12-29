// @vitest-environment node
import express from 'express';
import request from 'supertest';
import { beforeEach, expect, it, vi } from 'vitest';
import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { permissionGate } from '#api/middleware/permissionGate.mjs';

const routes = ['GET /device', 'GET /device/config', 'GET /device/playing', 'GET /device/activities', 'GET /device/self/input', 'GET /device/:deviceId',
  'GET /device/:deviceId/activities', 'GET /device/:deviceId/session', 'GET /device/:deviceId/screens', 'POST /device/:deviceId/input', 'POST /device/:deviceId/reading', 'POST /device/:deviceId/session/transport', 'POST /device/:deviceId/session/queue/:op', 'POST /device/:deviceId/session/handoff',
  'GET /device/:deviceId/load', 'POST /device/:deviceId/load', 'GET /device/:deviceId/off', 'GET /device/:deviceId/volume/:level', 'GET /device/:deviceId/mix',
  'PUT /device/:deviceId/mix', 'GET /device/:deviceId/keeps', 'POST /device/:deviceId/keeps', 'POST /device/:deviceId/keep', 'POST /device/:deviceId/presence',
  'POST /device/:deviceId/activities', 'POST /device/:deviceId/excursion', 'POST /device/:deviceId/commands', 'POST /device/:deviceId/unreviewed'];
const permissions = ['device.read', 'device.write', 'device.control.read', 'device.control.write'];
const ran = vi.fn();
let app, person, roles, live, atHandler, allowed;

beforeEach(async () => {
  ran.mockClear();
  atHandler = null;
  live = true;
  roles = ['member'];
  allowed = permissions;
  person = { householdId: 'home', session: { id: 'sid' }, actor: { kind: 'account', id: 'pat' }, evidence: [{ kind: 'session', expiresAt: 20 }] };
  const membership = () => ({ householdId: 'home', active: true, accountId: 'pat', personId: 'pat', roles, ageClass: 'adult' });
  const catalog = createFoundationActionCatalog();
  const runtime = { catalog, routes: { enabledFor: () => true, isCurrent: () => live }, sessionStore: { resolve: () => live },
    directory: { forAccount: membership, member: membership },
    accessService: new AccessService({ audit: () => 'receipt', catalog, clock: () => 1, memberships: { forAccount: membership },
      policies: { read: () => ({ revision: 1, grants: allowed.map(action => ({ id: action, action, scope: 'household', effect: 'allow',
        grantee: { kind: 'role', id: 'member' } })) }) } }) };
  const { result } = await captureExpressAssembly({ Router: express.Router, catalog,
    policyRuntime: () => ({ runtime, primary: 'home', enforce: true }),
    assemble() {
      const server = express();
      server.use('/api/v1', express.json(), (req, _res, next) => {
        req.householdId = 'home';
        if (person) req.authIdentity = { ...person, membership: membership() };
        req.activityRollout = { canPublish: (_home, id) => id === 'tv', canRead: () => false };
        next();
      }, permissionGate({ requireAdmission: true, appRoutes: { admin: ['device/*'] }, inheritedAdmission: (...args) => runtime.inheritedAdmission(...args) }),
      (_req, _res, next) => { atHandler?.(); next(); });
      for (const row of routes) {
        const [method, path] = row.split(' ');
        server[method.toLowerCase()]('/api/v1' + path, async (req, res) => {
          ran(row, (await req.activityAccess?.('tv'))?.canControl?.('any'));
          res.json({ tv: !!(await req.activityAccess?.('tv'))?.canView, other: !!(await req.activityAccess?.('other'))?.canView });
        });
      }
      return server;
    } });
  app = result;
});
const call = (method, path) => request(app)[method]('/api/v1/device' + path);

it('requires only device.read for a person to see a device\'s screens', async () => {
  allowed = ['device.read'];
  for (const method of ['get', 'head']) await call(method, '/tv/screens').expect(200);
  allowed = ['device.write'];
  for (const method of ['get', 'head']) await call(method, '/tv/screens').expect(403);
  expect(ran).toHaveBeenCalledTimes(2);
});

it('lets a person with the device permissions find, watch and control a screen', async () => {
  for (const path of ['', '/config', '/playing', '/tv', '/tv/session', '/tv/load?play=plex:1', '/tv/off', '/tv/volume/20', '/tv/mix', '/browser:abc123/session']) {
    await call('get', path).expect(200);
  }
  for (const path of ['/tv/input', '/tv/reading', '/tv/session/transport', '/tv/session/queue/add', '/tv/session/handoff', '/tv/load']) await call('post', path).expect(200);
  await call('put', '/tv/mix').expect(200);
  await call('get', '/activities').expect(200, { tv: true, other: false });
});

it('separates looking from controlling, and gives nothing without a role', async () => {
  allowed = ['device.read', 'device.control.read'];
  await call('get', '/tv/session').expect(200);
  for (const path of ['/tv/off', '/tv/load', '/tv/volume/20']) await call('get', path).expect(403);
  for (const path of ['/tv/session/transport', '/tv/input', '/tv/reading']) await call('post', path).expect(403);
  allowed = [];
  await call('get', '/tv/session').expect(403);
  person = null;
  await call('get', '/tv/session').expect(401);
  expect(ran).toHaveBeenCalledTimes(1);
});

it('names what may be done to a screen only to a person who may do it', async () => {
  const ask = async () => { ran.mockClear(); await call('get', '/tv/activities').expect(200); return ran.mock.calls[0][1]; };
  expect(await ask()).toBe(true);
  allowed = ['device.read'];
  expect(await ask()).toBe(false);
});

it('never lets a person speak for a device', async () => {
  roles = ['member', 'owner'];
  for (const path of ['/tv/keeps', '/tv/presence', '/tv/activities', '/tv/excursion', '/tv/commands', '/tv/unreviewed']) {
    const { status } = await call('post', path);
    expect([401, 403, 503], path).toContain(status);
  }
  expect([401, 403]).toContain((await call('get', '/self/input')).status);
  expect(ran).not.toHaveBeenCalled();
});

it('shows what a phone keeps only to an owner or administrator', async () => {
  await call('get', '/phone/keeps').expect(403);
  await call('post', '/phone/keep').expect(403);
  roles = ['member', 'admin'];
  await call('get', '/phone/keeps').expect(200);
  await call('post', '/phone/keep').expect(200);
});

it('refuses another site, another household, and a session that ended', async () => {
  await call('get', '/tv/off').set('Sec-Fetch-Site', 'cross-site').expect(403);
  await call('get', '/tv/off?household=other').expect(403);
  await call('post', '/tv/load').send({ householdId: 'other' }).expect(403);
  atHandler = () => { live = false; };
  await call('get', '/tv/off').expect(403);
  live = true;
  atHandler = null;
  person = { ...person, householdId: 'east' };
  await call('get', '/tv/off').expect(403);
  expect(ran).not.toHaveBeenCalled();
});
