// @vitest-environment node
import { createAuthorization } from '../../../../__capabilities/authorization/server/public.mjs';
import { it, expect, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { roomAccess, stationIngress, screenIdentityResolver } from '#api/middleware/screenIdentityResolver.mjs';
import { createScreensRouter } from '#api/v1/routers/screens.mjs';
import { ScreensQueryService } from '../../../../__capabilities/screen-host/server/application/ScreensQueryService.mjs';
import { SCREEN_APP_IDS } from '../../../../__capabilities/screen-host/portable/appIds.mjs';
import { createPianoRouter } from '../../../../__app_modules/learning/piano/server/api/piano.mjs';

it('Separate rooms and private controls', async () => {
  const app = express();
  app.set('trust proxy', 'loopback');
  const headers = { Host: 'station.example', 'X-Forwarded-Proto': 'https', Cookie: '__Host-dayside_station=synthetic' };
  const station = { id: 'den', householdId: 'one', kind: 'device' };
  const registry = { verifyStation: vi.fn(async () => station) };
  const grant = id => station.grants = [{ action: 'room.view', scope: 'resource', resource: { type: 'app', id } }];
  app.use((req, res, next) => { Object.assign(req, { householdId: 'one', isLocal: true, deviceId: 'fleet:foreign', deviceIdSource: 'header' }); next(); });
  app.use(roomAccess({ sharedScreen: sharedScreenPolicy, registry, installationHousehold: 'one',
    scopedAuth: { routes: { enabledFor: () => true } } }));
  app.use(screenIdentityResolver({ isDeclaredScreen: () => true, scoped: () => true }));
  app.use('/screens', createScreensRouter({ screensQueryService: new ScreensQueryService({ screensRepository: {
    findScreenById: () => ({ screen: 'den', layout: { widget: 'clock' }, actions: { private: true } }),
  }, logger: {} }) }));
  const display = { quietHours: [21, 7], idleRefresh: 90 };
  app.use('/piano', createPianoRouter({ pianoContainer: {}, producerRecords: {}, idFactory: vi.fn(), displayConfig: () => display }));
  const catalog = vi.fn(() => [{ id: 'demo', valid: true, private: true }]);
  app.use('/gaming', createGamingRouter({ gamingApplication: { listPartyGamesCatalog: catalog } }));
  grant('party-games');
  await request(app).get('/gaming/environments/party-games/catalog').set(headers).expect(200, { entries: [{ id: 'demo', valid: true }] });
  await request(app).get('/gaming/environments/party-games/profile').set(headers).expect(200, { members: [], teams: [] });
  grant('piano');
  await request(app).get('/gaming/environments/party-games/catalog').set(headers).expect(403);
  expect(catalog).toHaveBeenCalledTimes(1);
  const effects = vi.fn();
  app.use((req, res) => { effects(); res.sendStatus(200); });
  await request(app).get('/camera').set('Host', 'station.example').set('X-Forwarded-Proto', 'https').expect(401);
  for (const id of SCREEN_APP_IDS) {
    grant(id);
    await request(app).get('/screens/den/apps/' + id).set(headers).expect(200, { stationId: 'den', householdId: 'one', appId: id });
    await request(app).get('/screens/den/apps/' + SCREEN_APP_IDS.find(other => other !== id)).set(headers).expect(403);
    await request(app).get('/admin/' + id).set(headers).expect(403);
  }
  station.grants = [{ scope: 'resource', action: 'room.view', resource: { type: 'screen', id: 'den' } }];
  await request(app).get('/screens/den').set(headers).expect(200, { screen: 'den', room: { stationId: 'den', householdId: 'one' }, layout: { widget: 'clock' } });
  await request(app).get('/screens/other').set(headers).expect(403);
  grant('piano');
  await request(app).get('/piano/display-config').set(headers).expect(200, display);
  expect(registry.verifyStation).toHaveBeenCalledWith('synthetic', 'one');
  for (const path of ['/camera/den/snap', '/home/tv/on', '/school/roster', '/screens/other/apps/piano']) {
    await request(app).get(path).set(headers).expect(403);
  }
  await request(app).post('/home-dashboard/toggle').set(headers).set('Origin', 'https://other.example').expect(403);
  registry.verifyStation.mockResolvedValue(null);
  await request(app).get('/piano/display-config').set(headers).expect(401);
  expect(effects).not.toHaveBeenCalled();
});

import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { createHomeAutomationRouter } from '../../../../__app_modules/household/home/server/api/homeAutomation.mjs';
import { createCameraRouter } from '../../../../__app_modules/household/camera/server/api/camera.mjs';

it('checks current grants and installation ownership before reading cameras or controlling devices', async () => {
  const householdId = 'one';
  const member = { active: true, householdId, personId: 'alice', accountId: 'alice', ageClass: 'adult', roles: ['member'], revision: 1 };
  const identity = { session: { id: 's' }, householdId, membership: member, actor: { kind: 'account', id: 'alice' },
    evidence: [{ kind: 'session', ref: 's', expiresAt: 100 }] };
  const grants = ['camera.read', 'home.control'].map(action => ({
    id: action, action, scope: 'household', grantee: { kind: 'person', id: 'alice' }, effect: 'allow',
  }));
  const policies = { read: () => ({ revision: 4, grants, householdId }) };
  const accessService = new AccessService({ catalog: createFoundationActionCatalog(), policies, clock: () => 1, memberships: { forAccount: () => member } });
  const app = express();
  app.set('trust proxy', 'loopback');
  app.use((req, res, next) => {
    Object.assign(req, { authIdentity: identity, householdId });
    next();
  }, roomAccess({ sharedScreen: sharedScreenPolicy, installationHousehold: householdId, scopedAuth: { accessService,
    routes: { enabledFor: () => true, isCurrent: () => true }, sessionStore: { resolve: () => true } } }));
  const controlTv = vi.fn(() => ({ value: { ok: true } }));
  const listCameras = vi.fn(() => []);
  app.use(['/home', '/home-automation'], createHomeAutomationRouter({ homeAutomationService: { controlTv, getWeather: () => ({ value: { sunny: true } }) }, logger: {} }));
  app.use('/camera', createCameraRouter({ cameraService: { listCameras } }));
  const headers = { Host: 'home.example', 'X-Forwarded-Proto': 'https', Origin: 'https://home.example' };
  await request(app).get('/home/tv/on').set(headers).expect(200);
  await request(app).get('/home/tv/on').expect(403);
  await request(app).get('/home-automation/tv/on?household=two').set(headers).expect(403);
  await request(app).get('/camera').expect(200);
  grants.length = 0;
  grants.push({ id: 'weather', action: 'home.read', scope: 'household',
    grantee: { kind: 'person', id: 'alice' }, effect: 'allow' });
  await request(app).get('/home/weather').expect(200, { sunny: true });
  await request(app).head('/home-automation/weather').expect(200);
  await request(app).get('/CAMERA').expect(403);
  await request(app).get('/home-automation/tv/on').set(headers).expect(403);
  expect(controlTv).toHaveBeenCalledTimes(1);
  expect(listCameras).toHaveBeenCalledTimes(1);
});

it('restricts pairing to the dedicated TLS origin', async () => {
  const app = express();
  app.set('trust proxy', 'loopback');
  app.use(stationIngress('https://station.example'), (req, res) => res.sendStatus(204));
  const headers = { Host: 'station.example', 'X-Forwarded-Proto': 'https' };
  await request(app).post('/session').set(headers).expect(204);
  await request(app).post('/session').set('Host', headers.Host).expect(403);
  await request(app).post('/session').set(headers).set('Origin', 'https://other.example').expect(403);
});

import { createGamingRouter } from '../../../../__app_modules/games/party-games/server/composition/gamingHttp.mjs';
import { createDeviceRouter } from '#api/v1/routers/device.mjs';
import { sensitiveBrowserAccess } from '#api/middleware/sensitiveBrowserAccess.mjs';
import { permissionGate } from '#api/middleware/permissionGate.mjs';
import * as sharedScreenPolicy from '#apps/auth/sharedScreen.mjs';

it('limits Piano to its own screen state and same-origin power operations', async () => {
  const app = express();
  app.set('trust proxy', 'loopback');
  const headers = { Host: 'station.example', 'X-Forwarded-Proto': 'https', Cookie: '__Host-dayside_station=synthetic' };
  const origin = 'https://station.example';
  const station = { id: 'den', householdId: 'one', kind: 'device', grants: [
    { action: 'room.view', scope: 'resource', resource: { type: 'app', id: 'piano' } },
  ] };
  const appRoutes = { admin: ['device/*'] };
  const catalog = createFoundationActionCatalog();
  const screenService = { setScreen: vi.fn(() => ({ result: { ok: true } })),
    override: vi.fn(() => ({ override: { state: 'off' } })), clearOverride: vi.fn(() => ({ ok: true })) };
  const fleetService = { state: vi.fn(() => ({ state: { content: { screenOn: true, private: true } } })) };
  app.use((req, res, next) => { req.householdId = 'one'; next(); },
    roomAccess({ sharedScreen: sharedScreenPolicy, registry: { verifyStation: () => station }, installationHousehold: 'one',
      appRoutes, scopedAuth: { routes: { enabledFor: () => true } } }),
    sensitiveBrowserAccess({ appRoutes, installationHousehold: 'one',
      scopedAuth: { catalog, authorization: ports => createAuthorization({ catalog, ...ports }), routes: { enabledFor: () => true } },
      browserCutover: { surface: () => ({ enabledFor: () => true }) } }),
    screenIdentityResolver({ isDeclaredScreen: () => true, scoped: () => true }),
    permissionGate({ roles: {}, appRoutes }));
  app.use('/device', createDeviceRouter({ screenService, fleetService }));
  await request(app).get('/device/den').set(headers).expect(200, { content: { screenOn: true } });
  await request(app).get('/device/den/screen/override').set(headers).expect(200);
  await request(app).delete('/device/den/screen/override').set(headers).set('Origin', origin).expect(200);
  await request(app).get('/device/den/screen/on').set(headers).set('Sec-Fetch-Site', 'same-origin').expect(200);
  await request(app).get('/device/den/screen/off').set(headers).expect(403);
  await request(app).delete('/device/den/screen/override').set(headers).expect(403);
  // sharedScreen.test.mjs covers screen/toggle, with the check at the handler that refuses it.
  for (const path of ['/device/other', '/device/other/screen/on', '/device/den/session']) {
    await request(app).get(path).set(headers).set('Origin', origin).expect(403);
  }
  expect(screenService.setScreen.mock.calls).toEqual([['den', 'on']]);
  expect(screenService.clearOverride.mock.calls).toEqual([['den']]);
  expect(fleetService.state.mock.calls).toEqual([['den']]);
});

it('ignores local fleet headers outside scoped room routes', async () => {
  const app = express();
  app.use((req, res, next) => {
    Object.assign(req, { isLocal: true, deviceId: 'fleet:foreign', deviceIdSource: 'header' });
    next();
  }, screenIdentityResolver({ isDeclaredScreen: () => true, scoped: () => true }));
  app.get('/other', (req, res) => res.json({ screen: req.screen ?? null }));
  await request(app).get('/other').expect(200, { screen: null });
});
