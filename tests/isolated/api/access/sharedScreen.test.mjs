// @vitest-environment node
import express from 'express';
import request from 'supertest';
import { beforeEach, expect, it, vi } from 'vitest';
import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';
import { policyForHttp } from '#composition/access/routerPolicies.mjs';
import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { sharedScreenAreas, sharedScreenGrants, SHARED_SCREEN_AREAS, sharedScreenMatches, sharedScreenOperations } from '#apps/auth/sharedScreen.mjs';
import { roomAccess } from '#api/middleware/screenIdentityResolver.mjs';
import { permissionGate } from '#api/middleware/permissionGate.mjs';

const origin = 'https://station.example';
const grant = (action, id) => ({ action, scope: 'resource', effect: 'allow', resource: { type: 'app', id } });
const ran = vi.fn();
let app, current, atHandler;

const routes = ['GET /home/weather', 'GET /home/events', 'POST /home/ha/script/:scriptId', 'GET /home/keyboard{/:keyboard_id}', 'POST /home/ha/call',
  'GET /finance/data/daytoday', 'GET /economy/users/:userId/bank', 'GET /lifelog/weight', 'GET /health/daily', 'GET /admin/apps',
  'GET /fitness/sessions/:sessionId', 'DELETE /fitness/sessions/:sessionId', 'GET /fitness/sessions/dates', 'POST /play/log', 'GET /list/:source{/*splat}',
  'GET /device/:deviceId/mix', 'PUT /device/:deviceId/mix/surface', 'GET /device/config', 'GET /home/calendar', 'GET /static/img/*splat'];

beforeEach(async () => {
  ran.mockClear();
  atHandler = null;
  current = { kind: 'device', householdId: 'home', id: 'den', credentialId: 'key', version: 1,
    grants: [grant('room.view', 'home'), grant('activity.record', 'home')] };
  const catalog = createFoundationActionCatalog();
  const runtime = { catalog, routes: { enabledFor: () => true } };
  const appRoutes = { home: ['home/*'], fitness: ['fitness/*'], admin: ['admin/*', 'device/*'], finance: ['finance/*'] };
  const { result } = await captureExpressAssembly({ Router: express.Router, catalog,
    policyRuntime: () => ({ runtime, primary: 'home', enforce: true }),
    assemble() {
      const server = express();
      server.set('trust proxy', 'loopback');
      server.use('/api/v1', express.json(), (req, _res, next) => { req.householdId = 'home'; next(); },
        roomAccess({ registry: { verifyStation: () => current }, stationOrigin: origin, installationHousehold: 'home', scopedAuth: runtime, appRoutes }),
        permissionGate({ requireAdmission: true, appRoutes, inheritedAdmission: (...args) => runtime.inheritedAdmission(...args) }),
        (_req, _res, next) => { atHandler?.(); next(); });
      for (const row of routes) {
        const [method, path] = row.split(' ');
        server[method.toLowerCase()]('/api/v1' + path, (req, res) => { ran(row); res.json({ screen: req.screen.id }); });
      }
      return server;
    } });
  app = result;
});
const call = (method, path, headers = {}) => request(app)[method]('/api/v1' + path).set({ Host: 'station.example',
  'X-Forwarded-Proto': 'https', Cookie: '__Host-dayside_station=synthetic', ...headers });
const own = { Origin: origin };

it('shows the household on the wall, and nothing of one person', async () => {
  await call('get', '/home/weather').expect(200, { screen: 'den' });
  await call('get', '/home/events').expect(200);
  await call('get', '/static/img/icon.svg').expect(200);
  for (const path of ['/finance/data/daytoday', '/economy/users/pat/bank', '/lifelog/weight', '/health/daily', '/admin/apps', '/home/calendar', '/device/config']) {
    await call('get', path).expect(403);
  }
  expect(ran).toHaveBeenCalledTimes(3);
});

it('acts only from its own page, with the second grant, and never outside the list', async () => {
  await call('post', '/home/ha/script/lamp', own).expect(200);
  await call('post', '/home/ha/script/lamp').expect(403);
  await call('get', '/home/keyboard/remote').expect(403);
  await call('get', '/home/keyboard/remote', { 'Sec-Fetch-Site': 'cross-site' }).expect(403);
  await call('get', '/home/keyboard/remote', { 'Sec-Fetch-Site': 'same-origin' }).expect(200);
  await call('post', '/home/ha/call', own).expect(403);
  await call('post', '/home/ha/script/lamp', own).send({ householdId: 'other' }).expect(403);
  current = { ...current, grants: [grant('room.view', 'home')] };
  await call('post', '/home/ha/script/lamp', own).expect(403);
  await call('get', '/home/weather').expect(200);
});

it('opens only the areas it was given, and only its own device', async () => {
  for (const path of ['/fitness/sessions/dates', '/list/plex/1']) await call('get', path).expect(403);
  await call('get', '/device/den/mix').expect(200);
  await call('put', '/device/den/mix/surface', own).expect(200);
  await call('get', '/device/attic/mix').expect(403);
  await call('put', '/device/attic/mix/surface', own).expect(403);
  current = { ...current, grants: ['fitness', 'media'].flatMap(id => [grant('room.view', id), grant('activity.record', id)]) };
  await call('get', '/fitness/sessions/dates').expect(200);
  await call('get', '/fitness/sessions/s1').expect(200);
  await call('delete', '/fitness/sessions/s1', own).expect(403);
  await call('get', '/list/plex/1').expect(200);
  await call('post', '/play/log', own).expect(200);
  await call('get', '/home/weather').expect(403);
});

it('stops a screen that was revoked, changed or re-paired after it was let in', async () => {
  const station = current;
  for (const change of [null, { ...station, grants: [] }, { ...station, version: 2 }, { ...station, id: 'attic' }, { ...station, credentialId: 'other' }]) {
    current = station;
    atHandler = () => { current = change; };
    await call('get', '/home/weather').expect(403);
  }
  current = station;
  atHandler = () => { throw new Error('store unavailable'); };
  await call('get', '/home/weather').expect(500);
  expect(ran).not.toHaveBeenCalled();
});

it('refuses a deny grant and a caller with a second identity', async () => {
  current = { ...current, grants: [{ ...grant('room.view', 'home'), effect: 'deny' }] };
  await call('get', '/home/weather').expect(403);
  current = { ...current, grants: [grant('room.view', 'home')] };
  await call('get', '/home/weather', { Authorization: 'Bearer other' }).expect(403);
});

it('lists only operations that have a permission, and none that are personal or administrative', () => {
  expect(SHARED_SCREEN_AREAS).toEqual(['media', 'home', 'fitness']);
  for (const { method, operation } of sharedScreenOperations()) {
    const policy = policyForHttp(method, operation.split(' ')[1]);
    expect(policy, operation).toBeTruthy();
    expect(policy.id, operation).not.toMatch(/^(finance|economy|health|life|lifelog|triage|feed|notes|journalist|admin|access|installation(?!\.config\.read)|agents|nutrition)\b/);
  }
  const all = SHARED_SCREEN_AREAS.flatMap(id => [grant('room.view', id), grant('activity.record', id)]);
  const paths = (method, path) => sharedScreenMatches({ method, path, screenId: 'a.b', grants: all }).length;
  expect(paths('GET', '/device/a.b')).toBe(1);
  expect(paths('GET', '/device/aXb')).toBe(0);
  expect(paths('GET', '/config/player')).toBe(1);
  expect(paths('GET', '/config/status')).toBe(0);
});

it('gives a paired screen its chosen areas and its own record, nothing else', () => {
  const grants = sharedScreenGrants('den', [{ id: 'home', act: false }, { id: 'fitness', act: true }]);
  expect(grants.map(row => [row.action, row.resource.type, row.resource.id])).toEqual([
    ['device.read', 'device', 'den'], ['device.write', 'device', 'den'], ['room.view', 'app', 'home'],
    ['room.view', 'app', 'fitness'], ['activity.record', 'app', 'fitness']]);
  expect(grants.every(row => row.scope === 'resource' && row.grantee.id === 'den')).toBe(true);
  expect(sharedScreenAreas(grants)).toEqual([{ id: 'home', act: false }, { id: 'fitness', act: true }]);
});
