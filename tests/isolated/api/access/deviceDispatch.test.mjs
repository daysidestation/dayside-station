import express from 'express';
import { workloadScope } from '../../../../__capabilities/iam/server/public.mjs';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { createDeviceRouter, phoneOfflineBinding, phoneProgress, stationRouter } from '#api/v1/routers/device.mjs';
import { roomAccess } from '#api/middleware/screenIdentityResolver.mjs';
import { permissionGate } from '#api/middleware/permissionGate.mjs';
import { workloadResolver } from '#api/middleware/deviceResolver.mjs';
import { policyForHttp } from '#composition/access/routerPolicies.mjs';
import { authorizeDevice, deviceBinding, permitsDevice } from '#composition/access/deviceDispatch.mjs';
import * as sharedScreenPolicy from '#apps/auth/sharedScreen.mjs';

const prefix = '/api/v1/device/:deviceId/';

it('binds both reads of its screens to the device on the route', () => {
  const path = prefix + 'screens';
  for (const method of ['GET', 'HEAD']) {
    const policy = policyForHttp(method, path);
    expect(policy.id).toBe('device.read');
    expect(deviceBinding(path, policy)).toBe('fleet');
  }
  expect(deviceBinding(path, policyForHttp('POST', path))).toBe(false);
});

it('does not broaden authority to load, audio, enrollment or administration', () => {
  for (const path of ['nfc/admin', 'offline-progress', 'ack']) {
    expect(deviceBinding(prefix + path, policyForHttp('POST', prefix + path))).toBe(false);
  }
});

it('binds actual fleet power and volume handlers to live device proof and exact grants', async () => {
  const catalog = createFoundationActionCatalog();
  const actor = { kind: 'device', id: 'remote' };
  const grants = [];
  const app = express();
  let live = true;
  const registry = {
    async verifyWorkload({ credential }) {
      if (credential !== 'proof' || !live) return null;
      return { ...actor, householdId: 'home', credentialId: 'key', version: 1, grants };
    },
  };
  const runtime = { accessService: new AccessService({ catalog, clock: Date.now, memberships: {},
    policies: { read: () => ({ revision: 1, householdId: 'home', grants }) } }) };
  app.use((req, res, next) => { req.householdId = 'home'; next(); }, workloadResolver(registry, workloadScope));
  for (const suffix of ['on', 'volume']) {
    const path = prefix + suffix;
    const policy = policyForHttp('GET', path);
    expect(deviceBinding(path, policy)).toBe(true);
    const action = policy.id;
    catalog.registerAction(policy);
    if (policy.kind === 'data') catalog.registerProjection({
      action, id: action + '.response', audience: 'actor', permits: permitsDevice,
    });
    grants.push({ id: action, action, effect: 'allow', scope: 'resource', grantee: actor, resource: { type: 'device', id: 'tv' } });
    for (const preview of [true, false]) {
      app.get(path, (req, res, next) => authorizeDevice({
        runtime, primary: 'home', req, res, next, preview, rule: { policy, action },
        invoke() {
          if (preview && req.get('test-revoke')) live = false;
          next();
        },
      }));
    }
  }
  const powerOn = vi.fn(async () => ({ result: { ok: true } }));
  const volumeState = vi.fn(async () => ({ result: { volume: 10 } }));
  app.use('/api/v1/device', createDeviceRouter({ fleetService: { powerOn, volumeState } }));
  const get = path => request(app).get('/api/v1/device/' + path).set('Authorization', 'Bearer proof');
  await request(app).get('/api/v1/device/tv/on').set('X-Dayside-Device', 'tv').expect(403);
  await get('tv/on').expect(200);
  await get('tv/volume').expect(200, { volume: 10 });
  await get('other/on').expect(403);
  await get('other/volume').expect(403);
  await get('tv/on?display=other').expect(403);
  await get('tv/on').set('test-revoke', 'yes').expect(403);
  expect(powerOn).toHaveBeenCalledTimes(1);
  expect(volumeState).toHaveBeenCalledTimes(1);
});

it('recognizes only the embedded phone and station proof handlers at their exact mounts', () => {
  const app = express();
  app.post(prefix + 'offline-binding', phoneOfflineBinding({}));
  app.post(prefix + 'offline-progress', phoneProgress({}));
  const station = stationRouter({});
  for (const layer of [...app.router.stack, ...station.stack]) {
    const path = layer.route.path.startsWith(prefix) ? layer.route.path : '/api/v1/device/station' + layer.route.path;
    const policy = policyForHttp('POST', path);
    expect(deviceBinding(path, policy, layer)).toBe('embedded');
    expect(deviceBinding(path + '/alias', policy, layer)).toBe(false);
    const replacement = express.Router().post(path, (_req, res) => res.sendStatus(204));
    expect(deviceBinding(path, policy, replacement.stack[0])).toBe(false);
  }
});

it('separates self reports from delegated session control and requires dedicated handoff grants', () => {
  for (const [suffix, kind] of [['presence', 'self'], ['session/transport', 'fleet'], ['input', 'fleet'], ['reading', 'fleet'], ['session/handoff', 'handoff']]) {
    const path = prefix + suffix;
    expect(deviceBinding(path, policyForHttp('POST', path))).toBe(kind);
  }
});

it('requires a primary admin session and target grant to reboot a device', async () => {
  const path = prefix + 'reboot';
  const policy = policyForHttp('POST', path);
  const rule = { action: policy.id, policy, deviceBinding: deviceBinding(path, policy) };
  expect(rule.deviceBinding).toBe('admin');
  const catalog = createFoundationActionCatalog();
  catalog.registerAction(policy);
  const grant = { id: 'reboot', action: policy.id, scope: 'resource', effect: 'allow',
    resource: { type: 'device', id: 'tv' }, grantee: { kind: 'account', id: 'admin' } };
  let live = true;
  const runtime = {
    routes: { isCurrent: () => true }, sessionStore: { resolve: () => live },
    accessService: new AccessService({ audit: () => 'fixture-receipt', catalog, clock: () => 1,
      memberships: { forAccount: () => ({ householdId: 'home', active: true, accountId: 'admin', roles: ['admin'], ageClass: 'adult' }) },
      policies: { read: () => ({ revision: 1, grants: [grant] }) } }),
  };
  const app = express();
  const reboot = vi.fn(async () => ({ result: { ok: true } }));
  app.post(path, (req, res, next) => {
    req.householdId = 'home';
    req.authIdentity = { householdId: 'home', session: { id: 'sid' }, actor: grant.grantee, evidence: [{ kind: 'session', expiresAt: 20 }] };
    return authorizeDevice({ runtime, primary: 'home', req, res, next, rule, invoke: () => next() });
  });
  app.use('/api/v1/device', createDeviceRouter({ fleetService: { reboot } }));
  await request(app).post('/api/v1/device/tv/reboot').expect(200);
  await request(app).post('/api/v1/device/other/reboot').expect(403);
  live = false;
  await request(app).post('/api/v1/device/tv/reboot').expect(403);
  expect(reboot).toHaveBeenCalledTimes(1);
});

it('preserves pairing checks and rejects a router whose verification middleware was stripped', async () => {
  const { createHomeAssistantRouter } = await import('../../../../__capabilities/home-assistant-bridge/server/api/homeAssistantRouter.mjs');
  const { captureExpressAssembly } = await import('#composition/access/httpSurfaceCapture.mjs');
  const bridge = { state: vi.fn(async id => ({ id })) };
  let valid = true;
  const router = createHomeAssistantRouter({ bridge, hub: {}, now: Date.now, pairingsFor: id => ({
    verify: async token => valid && token === id ? { id: 'fixture' } : null, touch: async () => {},
  }) });
  const catalog = createFoundationActionCatalog();
  const runtime = { catalog, routes: { enabledFor: () => true } };
  const path = '/api/v1/home-assistant/state';
  const { result, mounted } = await captureExpressAssembly({
    Router: express.Router, catalog, policyRuntime: () => ({ runtime, primary: 'home', enforce: true }),
    assemble() {
      const app = express();
      app.use((req, res, next) => { req.householdId = 'east'; next(); });
      app.use('/api/v1/home-assistant', router);
      return app;
    },
  });
  expect(mounted.find(row => row.operation === 'GET ' + path)?.surfaceId).toBe('http.home-assistant');
  const get = token => request(result).get(path).set('Authorization', 'Bearer ' + token);
  await get('home').expect(401);
  await get('east').expect(200, { id: 'east' });
  valid = false;
  await get('east').expect(401);
  expect(bridge.state).toHaveBeenCalledTimes(1);
  const layer = router.stack.find(row => row.route?.path === '/state');
  layer.route.stack.splice(1, 1);
  expect(deviceBinding(path, policyForHttp('GET', path), layer)).toBe(false);
});

it('forbids legacy missing phone credentials and returns undelivered commands after revocation', async () => {
  const putBack = vi.fn();
  let live = true;
  const phoneInbox = {
    serves: () => true,
    authorize: (id, token) => !token ? { ok: true, unauthenticated: true } : { ok: id === 'mobile' && live },
    poll: async () => { live = false; return [{ commandId: 'private' }]; },
    putBack,
  };
  const app = express();
  app.use((req, res, next) => { req.verifyWorkload = () => null; next(); });
  app.use(createDeviceRouter({ phoneInbox }));
  await request(app).get('/mobile/commands').expect(401);
  const response = await request(app).get('/mobile/commands').set('Authorization', 'Bearer proof').expect(401);
  expect(response.text).not.toContain('private');
  expect(putBack).toHaveBeenCalledWith('mobile', [{ commandId: 'private' }]);
});

it('accepts only the enrolled camera service with the exact camera grant', async () => {
  const { createCameraRouter } = await import('../../../../__app_modules/household/camera/server/api/camera.mjs');
  const { captureExpressAssembly } = await import('#composition/access/httpSurfaceCapture.mjs');
  const catalog = createFoundationActionCatalog();
  const actor = { kind: 'service', id: 'doorbell' };
  const grant = { id: 'bell', action: 'camera.event.write', scope: 'resource', effect: 'allow',
    resource: { type: 'camera', id: 'porch' }, grantee: actor };
  const runtime = { catalog, routes: { enabledFor: () => true }, accessService: new AccessService({
    catalog, clock: Date.now, memberships: {}, policies: { read: () => ({ revision: 1, grants: [grant] }) },
  }) };
  const received = vi.fn();
  const { result } = await captureExpressAssembly({
    Router: express.Router, catalog, policyRuntime: () => ({ runtime, primary: 'home', enforce: true }),
    assemble() {
      const app = express();
      app.use(express.json(), (req, res, next) => { req.householdId = 'home'; next(); });
      app.use(workloadResolver({ verifyWorkload: async ({ credential }) => credential === 'proof' && {
        ...actor, householdId: 'home', credentialId: 'bell', version: 1, grants: [grant],
      } }, workloadScope));
      const appRoutes = { camera: ['camera/*'] };
      app.use('/api/v1', roomAccess({ sharedScreen: sharedScreenPolicy, scopedAuth: runtime, installationHousehold: 'home', appRoutes }),
        permissionGate({ requireAdmission: true, appRoutes,
          inheritedAdmission: (...args) => runtime.inheritedAdmission(...args) }));
      app.use('/api/v1/camera', createCameraRouter({ logger: {}, cameraService: { hasCamera: () => true }, cameraEvents: { received } }));
      return app;
    },
  });
  const event = (id, token) => request(result).post('/api/v1/camera/' + id + '/event')
    .set('Authorization', 'Bearer ' + token).send({ event: 'motion' });
  await request(result).get('/api/v1/camera/porch/snap').set('Authorization', 'Bearer proof').expect(401);
  await request(result).post('/api/v1/camera/porch/event').expect(401);
  await event('porch', 'proof').expect(200);
  await event('porch', 'wrong').expect(403);
  await event('yard', 'proof').expect(403);
  expect(received).toHaveBeenCalledTimes(1);
});

it('keeps station projections narrow and rechecks exact targets and grants after admission', async () => {
  const { captureExpressAssembly } = await import('#composition/access/httpSurfaceCapture.mjs');
  const { currentStationRequest } = await import('#api/middleware/screenIdentityResolver.mjs');
  const catalog = createFoundationActionCatalog();
  const station = { kind: 'device', householdId: 'home', id: 'screen', credentialId: 'key', version: 7,
    grants: [{ action: 'room.view', scope: 'resource', effect: 'allow', resource: { type: 'app', id: 'piano' } }] };
  let current = station;
  const registry = { verifyStation: () => current };
  const runtime = { catalog, routes: { enabledFor: () => true } };
  const display = vi.fn();
  const power = vi.fn(() => ({ result: { ok: true } }));
  const state = vi.fn(() => ({ state: { content: { screenOn: true, private: true } } }));
  const { result } = await captureExpressAssembly({
    Router: express.Router, catalog, policyRuntime: () => ({ runtime, primary: 'home', enforce: true }),
    assemble() {
      const app = express();
      app.set('trust proxy', 'loopback');
      const appRoutes = { piano: ['piano/*'], admin: ['device/*'] };
      app.use('/api/v1', (req, _res, next) => { current = station; req.householdId = 'home'; next(); },
        roomAccess({ sharedScreen: sharedScreenPolicy, registry, installationHousehold: 'home', scopedAuth: runtime, appRoutes }),
        permissionGate({ requireAdmission: true, appRoutes,
          inheritedAdmission: (...args) => runtime.inheritedAdmission(...args) }),
        async (req, res, next) => {
          if (req.get('test-revoke')) current = null;
          if (req.get('test-grant')) current = { ...station, grants: [] };
          if (req.get('test-version')) current = { ...station, version: 8 };
          if (req.get('test-rewrite')) req.url = '/device/screen/screen/off';
          if (req.get('test-action')) return res.sendStatus(await currentStationRequest(req, 'home.control') ? 200 : 403);
          next();
        });
      app.use('/api/v1/device', createDeviceRouter({ fleetService: { state }, screenService: { setScreen: power } }));
      app.get('/api/v1/piano/display-config', (_req, res) => { display(); res.json({ ok: true }); });
      return app;
    },
  });
  const get = path => request(result).get('/api/v1/' + path).set({
    Host: 'station.example', 'X-Forwarded-Proto': 'https', Cookie: '__Host-dayside_station=synthetic',
    'Sec-Fetch-Site': 'same-origin',
  });
  await get('device/screen').expect(200, { content: { screenOn: true } });
  await get('device/screen/screen/on').expect(200);
  await get('piano/display-config').expect(200);
  for (const mode of ['revoke', 'grant', 'version', 'rewrite', 'action']) {
    await get('device/screen/screen/on').set('test-' + mode, 'yes').expect(403);
    await get('piano/display-config').set('test-' + mode, 'yes').expect(403);
  }
  expect(display).toHaveBeenCalledTimes(1);
  expect(power.mock.calls).toEqual([['screen', 'on']]);
  expect(state).toHaveBeenCalledTimes(1);
});

it('takes a paired screen\'s own report with no household grant, and nobody else\'s', async () => {
  const { captureExpressAssembly } = await import('#composition/access/httpSurfaceCapture.mjs');
  const { sharedScreenGrants } = await import('#apps/auth/sharedScreen.mjs');
  const catalog = createFoundationActionCatalog();
  const paired = { kind: 'device', householdId: 'home', id: 'screen', credentialId: 'screen.screen', version: 1, bindingRevision: 0,
    grants: sharedScreenGrants('screen', [{ id: 'home', act: false }]) };
  let current = paired;
  const household = { householdId: 'home', revision: 1, grants: [] };
  const policies = { read: () => household, readForDecision: () => household };
  const registry = { verifyStation: () => current, verifyWorkload: ({ operation, target }) => {
    const grants = current?.grants.filter(g => g.action === operation && g.resource.type === target.type && g.resource.id === target.id);
    return grants?.length ? { ...current, grants } : null;
  } };
  const runtime = { catalog, policies, routes: { enabledFor: () => true },
    accessService: new AccessService({ catalog, clock: Date.now, memberships: {}, policies }) };
  const activityService = { open: vi.fn(() => 'lease') };
  const { result } = await captureExpressAssembly({
    Router: express.Router, catalog, policyRuntime: () => ({ runtime, primary: 'home', enforce: true }),
    assemble() {
      const app = express();
      app.set('trust proxy', 'loopback');
      const appRoutes = { admin: ['device/*'] };
      app.use('/api/v1', express.json(), (req, _res, next) => {
        req.householdId = 'home';
        req.activityRollout = { canPublish: () => true };
        next();
      }, roomAccess({ sharedScreen: sharedScreenPolicy, registry, installationHousehold: 'home', scopedAuth: runtime, appRoutes }),
      permissionGate({ requireAdmission: true, appRoutes, inheritedAdmission: (...args) => runtime.inheritedAdmission(...args) }));
      app.use('/api/v1/device', createDeviceRouter({ activityService }));
      return app;
    },
  });
  const report = id => request(result).post(`/api/v1/device/${id}/activities?version=1`).set({ Host: 'station.example',
    Origin: 'https://station.example', 'X-Forwarded-Proto': 'https', Cookie: '__Host-dayside_station=synthetic' })
    .send({ protocol: 'device-activities.v1', action: 'open', slot: 'browser', instanceId: 'page' });
  expect((await report('screen').expect(200)).body.lease).toBe('lease');
  await report('other').expect(403);
  household.grants = [{ id: 'no', action: 'device.write', scope: 'resource', effect: 'deny',
    grantee: { kind: 'device', id: 'screen' }, resource: { type: 'device', id: 'screen' } }];
  await report('screen').expect(403);
  household.grants = [];
  current = { ...paired, grants: [] };
  await report('screen').expect(403);
  expect(activityService.open).toHaveBeenCalledTimes(1);
});

it('binds the audio mix routes exactly as the volume routes they sit beside', () => {
  // The screen's mix is its volume: /mix answers as /volume (device control),
  // a phone's /session/mix as its /session/volume (delegated session control).
  for (const [method, mixPath, volumePath] of [
    ['GET', 'mix', 'volume'],
    ['PUT', 'mix', 'volume/:level'],
    ['PUT', 'mix/surface', 'volume/:level'],
    ['POST', 'mix/import', 'volume/:level'],
    ['PUT', 'session/mix', 'session/volume'],
  ]) {
    const mixPolicy = policyForHttp(method, prefix + mixPath);
    const volumePolicy = policyForHttp(method === 'GET' ? 'GET' : 'PUT', prefix + volumePath);
    expect(mixPolicy.id).toBe(volumePolicy.id);
    expect(deviceBinding(prefix + mixPath, mixPolicy)).toBe(deviceBinding(prefix + volumePath, volumePolicy));
    expect(deviceBinding(prefix + mixPath, mixPolicy)).not.toBe(false);
  }
});

it('a phone\'s mix press gets the same enforced decision as its volume press', async () => {
  const catalog = createFoundationActionCatalog();
  const actor = { kind: 'device', id: 'remote' };
  const grants = [];
  const app = express();
  app.use(express.json());
  const registry = {
    async verifyWorkload({ credential }) {
      if (credential !== 'proof') return null;
      return { ...actor, householdId: 'home', credentialId: 'key', version: 1, grants };
    },
  };
  const runtime = { accessService: new AccessService({ catalog, clock: Date.now, memberships: {},
    policies: { read: () => ({ revision: 1, householdId: 'home', grants }) } }) };
  app.use((req, res, next) => { req.householdId = 'home'; next(); }, workloadResolver(registry, workloadScope));
  const registered = new Set();
  for (const suffix of ['session/volume', 'session/mix']) {
    const path = prefix + suffix;
    const policy = policyForHttp('PUT', path);
    expect(deviceBinding(path, policy)).toBe('fleet');
    if (!registered.has(policy.id)) {
      registered.add(policy.id);
      catalog.registerAction(policy);
      grants.push({ id: policy.id, action: policy.id, effect: 'allow', scope: 'resource', grantee: actor, resource: { type: 'device', id: 'tv' } });
    }
    app.put(path, (req, res, next) => authorizeDevice({
      runtime, primary: 'home', req, res, next, preview: false, rule: { policy, action: policy.id }, invoke: () => next(),
    }));
  }
  const config = vi.fn(async () => ({ ok: true }));
  app.use('/api/v1/device', createDeviceRouter({ sessionService: { configured: () => true, config } }));
  const put = (path, body) => request(app).put('/api/v1/device/' + path).set('Authorization', 'Bearer proof').send(body);
  const volume = { commandId: 'c1', level: 40 };
  const mix = { commandId: 'c2', channel: 'master', level: 40 };
  for (const [target, status] of [['tv', 200], ['other', 403]]) {
    expect((await put(target + '/session/volume', volume)).status).toBe(status);
    expect((await put(target + '/session/mix', mix)).status).toBe(status);
  }
  expect((await request(app).put('/api/v1/device/tv/session/mix').send(mix)).status)
    .toBe((await request(app).put('/api/v1/device/tv/session/volume').send(volume)).status);
  expect(config).toHaveBeenCalledTimes(2);
});

it('never authorizes Zoom via generic fleet control, even with a valid device binding', () => {
  const path = prefix + 'meetings/zoom';
  for (const method of ['GET', 'POST']) {
    expect(deviceBinding(path, policyForHttp(method, path))).toBe(false);
  }
});
