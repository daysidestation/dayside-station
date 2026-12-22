import { createServer } from 'node:http';
import { once } from 'node:events';
import { Readable } from 'node:stream';
import express from 'express';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { createProxyRouter, createProxyPassthroughHandlers } from '#api/v1/routers/proxy.mjs';
import { ProxyService } from '#system/proxy/ProxyService.mjs';
import { ActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';
import { compileContracts } from '#composition/access/contractCatalog.mjs';
import { expandContractManifest } from '#composition/access/contractManifest.mjs';
import { loadContractManifests } from '#system/config/apiContractLoader.mjs';
import { validateApiDocument, validateApiPayload } from '#composition/access/openApiValidation.mjs';
import { checkSurfaceCoverage } from '#composition/access/surfaceCatalog.mjs';
import { inventory } from '../scripts/access/api-inventory.mjs';
import { CompositeHeroService } from '../__capabilities/content-catalog/server/application/proxy/CompositeHeroService.mjs';
import { RemoteThumbnailService } from '../__capabilities/content-catalog/server/application/proxy/RemoteThumbnailService.mjs';
import { PlaybackAudiencePolicy } from '../__app_modules/media/media/server/application/PlaybackAudiencePolicy.mjs';

const prefix = '/api/v1/proxy';
const providers = ['abs', 'immich', 'komga', 'plex', 'plex-live', 'plex-live-art', 'reddit'];
const content = 'fixture media';
const member = { householdId: 'home', personId: 'p', accountId: 'a', roles: ['member'], active: true };
const mediaAction = { id: 'media.play', scope: 'household', callerKinds: ['account'], surfaces: ['browser'], proof: ['session'] };

it('compiles the installed proxy declarations and preserves every mounted delivery and refusal', async () => {
  const effects = [];
  const upstream = createServer((req, res) => {
    effects.push({ provider: req.headers['x-fixture-provider'], method: req.method, url: req.url });
    res.setHeader('Content-Type', 'text/plain');
    res.end(req.method === 'HEAD' ? undefined : content);
  });
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  try {
    const catalog = new ActionCatalog([mediaAction]);
    const service = new ProxyService({ logger: {} });
    for (const provider of providers) {
      const name = provider === 'abs' ? 'audiobookshelf' : provider;
      service.register({ getServiceName: () => name, getBaseUrl: () => 'http://127.0.0.1:' + upstream.address().port,
        isConfigured: () => true, getAuthHeaders: () => ({ 'x-fixture-provider': provider }), getRetryConfig: () => ({ maxRetries: 0 }) });
    }
    let live = true;
    let playbackTarget;
    let proxyGrant = true;
    let mediaGrant = true;
    const grant = action => ({ id: action, action, scope: 'household', effect: 'allow', grantee: { kind: 'account', id: 'a' } });
    const accessService = new AccessService({ catalog, audit: () => true, memberships: { forAccount: () => member }, clock: () => 1,
      policies: { read: () => ({ householdId: 'home', revision: 1, grants: [...(mediaGrant ? [grant('media.play')] : []), ...(proxyGrant ? [grant('proxy.read')] : [])] }) } });
    const runtime = { catalog, accessService, routes: { enabledFor: () => true, isCurrent: () => live },
      sessionStore: { resolve: () => live } };
    const policy = new PlaybackAudiencePolicy({ ownerId: 'home', current: () => live, clock: () => 1,
      evaluator: { check: input => ({ effect: input.resource.id === playbackTarget ? 'allow' : 'deny' }) },
      runAuthorized: accessService.runAuthorized.bind(accessService) });
    const identity = { householdId: 'home', actor: { kind: 'account', id: 'a' }, membership: member,
      session: { id: 's' }, evidence: [{ kind: 'session', ref: 's', expiresAt: 100 }], surface: 'browser' };
    const hit = (name, result) => (...args) => { effects.push({ port: name }); return result(...args); };
    const artifact = Buffer.from(content);
    const resource = { size: artifact.length, mimeType: 'application/octet-stream',
      open: () => Readable.from([artifact]) };
    const body = () => new ReadableStream({ start(controller) { controller.enqueue(artifact); controller.close(); } });
    const opened = () => ({ kind: 'opened', status: 200, contentType: 'application/octet-stream', body: body() });
    const cachedImages = new Map();
    const cacheWrites = [];
    const imageResource = { ...resource, mimeType: 'image/jpeg' };
    const storeImage = key => { cachedImages.set(key, imageResource); cacheWrites.push(key); };
    const composite = new CompositeHeroService({
      cache: { findComposite: ({ bookId }) => cachedImages.get(bookId), storeComposite: ({ bookId }) => storeImage(bookId) },
      source: { loadImages: async () => ({ buffers: [artifact] }) }, render: async () => artifact,
    });
    const thumbnails = new RemoteThumbnailService({
      cache: { findThumbnail: id => cachedImages.get(id), storeThumbnail: id => storeImage(id) },
      source: { fetchThumbnail: async () => ({ artifact, contentType: 'image/jpeg' }) }, delay: async () => {}, logger: {},
    });
    const capture = await captureExpressAssembly({ Router: express.Router, catalog,
      policyRuntime: () => ({ runtime, primary: 'home', enforce: true }), assemble() {
        const router = createProxyRouter({ scopedAuth: runtime, logger: {},
          passthroughHandlers: createProxyPassthroughHandlers(service),
          proxyMediaService: {
            getProviderAudio: hit('audio', () => ({ kind: 'audio_stream', open: () => Readable.from([artifact]) })),
            getLocalContentMedia: hit('local-content', () => ({ kind: 'file', resource })),
            getContentMedia: hit('media.stream', () => ({ kind: 'document', body: '<score-partwise/>' })),
            getMediaTreeResource: hit('media', path => path ? { kind: 'file', resource } : { kind: 'missing_path' }),
          },
          compositeHeroService: { get: hit('composite', input => composite.get(input)) },
          getSubtitleSidecar: { execute: hit('subtitle', () => ({ kind: 'found', vtt: 'WEBVTT\n' })) },
          remoteThumbnailService: { get: hit('thumbnail', path => thumbnails.get(path)) },
          libbyCoverService: { open: hit('cover', opened) }, libbyStreamService: { open: hit('libby', opened) },
          dynamicStreamService: { open: hit('stream', () => ({ kind: 'playlist', body: '#EXTM3U\n' })) },
        });
        return express().use((req, _res, next) => {
          req.householdId = 'home';
          if (req.get('Authorization') === 'Bearer verified') {
            req.authIdentity = identity;
            req.authorizePlayback = (itemId, operation) => policy.authorizePlayback({ actor: identity, itemId, audience: 'p', operation });
          }
          next();
        }).use(prefix, router);
      } });
    const mounted = capture.mounted.filter(row => row.surfaceId === 'http.proxy');
    const observations = inventory({ mounted, registrations: catalog.inventory() });
    expect(observations.issues).toEqual([]);
    expect(observations.rows).toHaveLength(496);
    expect(observations.rows.filter(row => row.action)).toHaveLength(48);
    const [manifest] = loadContractManifests(['__backend']);
    const { declaration, errors } = expandContractManifest({ ...manifest, permissions: manifest.permissions.filter(p => ['media.play', 'proxy.read'].includes(p.id)), operations: [] });
    expect(errors).toEqual([]);
    expect(declaration.operations).toHaveLength(496);
    const compiled = compileContracts({ catalog, manifests: [declaration], rows: observations.rows });
    expect(compiled.issues).toEqual([]);
    expect(compiled.operations).toHaveLength(496);
    expect(validateApiDocument(compiled.openApi)).toEqual([]);
    for (const path of ['/media', '/retroarch/thumbnail']) for (const method of ['get', 'head']) {
      const empty = compiled.openApi.paths[prefix + path][method];
      const nested = compiled.openApi.paths[prefix + path + '/{splat}'][method];
      expect(empty.operationId).not.toEqual(nested.operationId);
      expect(empty['x-dayside-iam'].registeredOperationId).toEqual(nested.operationId);
      expect(empty.parameters).not.toContainEqual({ $ref: '#/components/parameters/ProxyRelativePath' });
      expect(nested.parameters).toContainEqual({ $ref: '#/components/parameters/ProxyRelativePath' });
      expect(empty.responses['400']).toBeDefined();
    }
    expect(compiled.permissions.every(permission => permission.defaultRoles.length === 0
      && permission.effects.includes('execute'))).toBe(true);
    expect(checkSurfaceCoverage({ catalog, mounted }).ok).toBe(true);
    const serialized = inventory({ mounted, registrations: catalog.inventory() });
    expect(serialized.issues).toEqual([]);
    expect(serialized.rows).toHaveLength(496);
    expect(serialized.rows.filter(row => row.unavailable === true)).toHaveLength(448);
    const forbidden = compiled.openApi.components.responses.ProxyForbidden;
    expect(validateApiPayload(forbidden.content['text/plain'].schema, 'Forbidden', compiled.openApi)).toEqual([]);
    expect(validateApiPayload(forbidden.content['text/plain'].schema, 403, compiled.openApi).length).toBeGreaterThan(0);

    const send = (method, target, proof = true) => {
      const call = request(capture.result)[method](prefix + target);
      return proof ? call.set('Authorization', 'Bearer verified') : call;
    };
    const refusalMethods = [...new Set(declaration.operations.filter(row => row.access === 'refused')
      .map(row => row.operation.split(' ', 1)[0].toLowerCase()))];
    expect(refusalMethods).toHaveLength(32);
    for (const provider of providers) for (const suffix of ['', '/folder/item?variant=preview']) {
      playbackTarget = '/' + provider + suffix;
      for (const method of ['get', 'head']) {
        const before = effects.length;
        await send(method, playbackTarget).expect(200);
        expect(effects.length).toBe(before + 1);
        await send(method, playbackTarget, false).expect(403);
        await send(method, playbackTarget + (suffix ? '&changed=1' : '?changed=1')).expect(403);
        expect(effects.length).toBe(before + 1);
      }
      const before = effects.length;
      for (const method of refusalMethods) {
        await send(method, playbackTarget).expect(403, 'Forbidden');
      }
      expect(effects.length).toBe(before);
    }
    playbackTarget = '/plex/video/:/transcode/universal/stop?session=fixture';
    await send('get', playbackTarget).expect(200, content);
    expect(effects.at(-1)).toMatchObject({ provider: 'plex', url: '/video/:/transcode/universal/stop?session=fixture' });

    const permitted = structuredClone(effects);
    mediaGrant = false;
    await send('get', playbackTarget).expect(403);
    mediaGrant = true;
    expect(effects).toEqual(permitted);

    const routes = [
      ['/audio/plex/item?stream=audio', 'audio'], ['/komga/composite/book/1', 'composite'],
      ['/libby/cover/card/title', 'cover'], ['/libby/stream/handle', 'libby'],
      ['/local-content/stream/talk/item', 'local-content'], ['/media/item', 'media'],
      ['/media/stream/item', 'media.stream'], ['/plex/subtitles/123/456', 'subtitle'],
      ['/retroarch/thumbnail/item', 'thumbnail'], ['/stream?src=https%3A%2F%2Fexample.invalid%2Fvideo', 'stream'],
    ];
    for (const [target, port] of routes) for (const method of ['get', 'head']) {
      playbackTarget = target;
      const before = effects.length;
      await send(method, target).expect(200);
      expect(effects.slice(before)).toEqual([{ port }]);
      const beforeRefusal = structuredClone(cacheWrites);
      proxyGrant = false;
      await send(method, target).expect(403);
      proxyGrant = true;
      await send(method, target, false).expect(403);
      expect(effects.length).toBe(before + 1);
      expect(cacheWrites).toEqual(beforeRefusal);
    }
    expect(cacheWrites).toEqual(['book', 'item']);
    for (const target of ['/media', '/retroarch/thumbnail']) {
      playbackTarget = target;
      await send('get', target).expect(400);
      await send('head', target).expect(400);
    }
    live = false;
    const before = structuredClone(effects);
    await send('get', playbackTarget).expect(403);
    expect(effects).toEqual(before);
  } finally {
    upstream.closeAllConnections();
    await new Promise(resolve => upstream.close(resolve));
  }
}, 30000);

import { financeFixture } from '../tests/_lib/api-contract/financeFixture.mjs';
import { CostApiService } from '#apps/cost/CostApiService.mjs';
import { CostReportingService } from '#apps/cost/services/CostReportingService.mjs';
import { CostBudgetService } from '#apps/cost/services/CostBudgetService.mjs';
import { CostEntry, CostBudget, Money, CostCategory, Attribution } from '#domains/cost/index.mjs';

it('preserves the shared finance permission and cost reporting effects for actual mounted operations', async () => {
  const entry = new CostEntry({ id: 'fixture-entry', occurredAt: new Date('2026-01-15'), amount: new Money(1.25, 'USD'),
    category: new CostCategory(['ai']), entryType: 'usage', attribution: new Attribution({ householdId: 'fixture', userId: 'alice', resource: 'fixture-resource' }) });
  const findByPeriod = vi.fn(() => [entry]);
  const sendAlert = vi.fn(async () => {});
  const budget = new CostBudget({ id: 'fixture-budget', name: 'Fixture budget', period: 'monthly',
    amount: new Money(1, 'USD'), householdId: 'fixture' });
  const findAll = vi.fn(() => [budget]);
  const budgetService = new CostBudgetService({ budgetRepository: { findAll }, costRepository: { findByPeriod },
    alertGateway: { sendAlert }, logger: {} });
  const reporting = new CostReportingService({ costRepository: { findByPeriod }, budgetService, logger: {} });
  const costApiService = new CostApiService({ reportingService: reporting, budgetService, referenceTime: () => new Date(2026, 0, 15) });
  const { app, validate, grants, state, member, identity, catalog } = await financeFixture({ costApiService });
  const call = request(app);
  const prefix = '/api/v1/cost';
  for (const path of ['/dashboard', '/spend/category', '/spend/user', '/spend/resource', '/entries', '/budgets']) {
    validate('get', prefix + path, await call.get(prefix + path).query({ household: 'fixture' }).expect(200));
    validate('head', prefix + path, await call.head(prefix + path).query({ household: 'fixture' }).expect(200));
  }
  const permission = catalog.permissions().find(p => p.id === 'finance.full.read');
  expect(permission.operations).toHaveLength(14);
  expect(permission.defaultRoles).toEqual([]);
  expect(permission.effects).toEqual(['read', 'write', 'execute']);
  expect(sendAlert).toHaveBeenCalledOnce();
  const before = findByPeriod.mock.calls.length;
  const budgetsBefore = findAll.mock.calls.length;
  state.household = identity.householdId = member.householdId = 'secondary';
  await call.get(prefix + '/dashboard').expect(403);
  state.household = identity.householdId = member.householdId = 'fixture';
  const [grant] = grants.splice(grants.findIndex(g => g.action === 'finance.full.read'), 1);
  await call.get(prefix + '/dashboard').expect(403);
  await call.head(prefix + '/entries').expect(403);
  await call.get(prefix + '/budgets').expect(403);
  expect(findAll).toHaveBeenCalledTimes(budgetsBefore);
  expect(sendAlert).toHaveBeenCalledOnce();
  expect(findByPeriod).toHaveBeenCalledTimes(before);
  // A non-enabled household retains its existing legacy role path.
  state.enabled = false;
  await call.get(prefix + '/dashboard').expect(200);
  expect(findByPeriod).toHaveBeenCalledTimes(before + 2);
  grants.push(grant);
});

it('declares the reviewed mounted device, room seat and shutdown operations', () => {
  const [manifest] = loadContractManifests(['__backend']);
  const { declaration, errors } = expandContractManifest(manifest);
  expect(errors).toEqual([]);
  expect(declaration.operations.filter(operation => [
    'device.read', 'device.control.read', 'device.control.write', 'activity.record',
    'admin.shutdown.read', 'admin.shutdown.write',
  ].includes(operation.action))).toHaveLength(54);
});

import { deviceFixture, deviceGrant } from '../tests/_lib/api-contract/deviceFixture.mjs';
import { createDeviceRouter } from '#api/v1/routers/device.mjs';
import { createAdminHouseholdRouter } from '#api/v1/routers/admin/household.mjs';
import { DeviceFleetControlService } from '#apps/devices/services/DeviceFleetControlService.mjs';
import { DeviceScreenControlService } from '#apps/devices/services/DeviceScreenControlService.mjs';
import { ScreenOverrideService } from '#apps/devices/services/ScreenOverrideService.mjs';
import { VolumeBoostService } from '#apps/devices/services/VolumeBoostService.mjs';
import { KioskCooldownService } from '#apps/shutdown/KioskCooldownService.mjs';
import { createRoomActivities } from '#composition/access/roomActivities.mjs';
import { roomAccess } from '#api/middleware/screenIdentityResolver.mjs';
import { ServiceCredentialRegistry } from '#apps/auth/ServiceCredentialRegistry.mjs';
import { YamlServiceCredentialStore, NodeServiceCredentialSecrets } from '#adapters/auth/YamlServiceCredentialStore.mjs';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

it('retains the mounted fleet, cooldown and signed room seat checks after compilation', async ({ onTestFinished }) => {
  const root = mkdtempSync(join(tmpdir(), 'device-contract-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const now = Date.now();
  let clockTime = now;
  const clock = { now: () => clockTime };
  const calls = [];
  const hit = (method, result) => (...args) => { calls.push([method, ...args]); return result(...args); };
  let screenOn = false;
  let level = 50;
  const capabilities = { deviceControl: true, contentControl: true, osControl: true, videoCall: false, volume: 'explicit', audioDevice: true };
  const device = {
    getState: hit('state', () => ({ id: 'screen-a', type: 'screen', capabilities, power: { state: screenOn ? 'on' : 'off' }, content: { screenOn } })),
    getStatus: () => ({ screenOn }),
    powerOn: hit('power-on', () => { screenOn = true; return { ok: true }; }),
    powerOff: hit('power-off', () => { screenOn = false; return { ok: true }; }),
    setScreen: hit('screen', value => { screenOn = value; return { ok: true }; }),
    getVolume: hit('volume-read', () => ({ ok: true, level })),
    setVolume: hit('volume', value => { level = value; return { ok: true, level }; }),
    volumePolicy: { cap: 70, boostMax: 90 },
    hasCapability: () => true,
    setAudioDevice: hit('audio', () => ({ ok: true })),
  };
  const devices = { get: id => id === 'screen-a' ? device : null, listDevices: hit('list', () => [
    { id: 'screen-a', type: 'screen', capabilities },
  ]) };
  const fleetService = new DeviceFleetControlService({ devices, logger: {}, callControl: { hasActive: () => false },
    volumeBoosts: new VolumeBoostService({ clock }), configuration: {
      householdDevices: hit('config', () => ({ devices: { 'screen-a': { bluetooth_input: { keyboards: ['fixture'] } } } })),
    } });
  const overrides = new ScreenOverrideService({ clock });
  const screenService = new DeviceScreenControlService({ devices, logger: {}, screenOverrides: overrides,
    nowMs: clock.now, holdPolicy: { onMinutes: () => 10, offMinutes: () => 10 } });
  const snapshot = { sessionId: 'fixture-session', state: 'playing', currentItem: { contentId: 'plex:1', format: 'video', surround: { fixture: true } },
    position: 1, queue: { items: [], currentIndex: -1, upNextCount: 0 }, config: { shuffle: false, repeat: 'off', shader: null, volume: 50 },
    meta: { ownerId: 'screen-a', updatedAt: new Date(now).toISOString() } };
  let online = true;
  const sessionService = { configured: () => true, canWake: () => false, playing: hit('playing', () => ['screen-a']),
    snapshot: hit('snapshot', () => ({ online, snapshot, lastSeenAt: new Date(now).toISOString() })) };
  const dispatchService = { configured: () => true, logLoadStart: () => {}, checkInput: () => ({ ok: true }),
    load: hit('load', () => ({ ok: true })), adopt: hit('adopt', (_id, _snapshot, dispatchId) => ({ kind: 'adopted', dispatchId, result: { ok: true } })) };
  const ambient = { configured: () => true, status: hit('ambient', () => ({ tier: 'art', expiresAt: null })) };
  const phoneInbox = { serves: () => true, keeps: hit('keeps', deviceId => ({ deviceId, installs: [], kept: {}, waiting: [], received: [], refused: [] })) };
  const presenceService = { configured: () => true, get: hit('presence', () => ({ presence: { receivedAt: null, devices: [] }, transitions: [], gate: null })) };
  const startStatusService = { get: hit('start', () => null) };
  let cooldownDoc = { devices: {} };
  const cooldowns = new KioskCooldownService({ clock, timezone: 'UTC', logger: {},
    repo: { read: async () => structuredClone(cooldownDoc), save: async value => { cooldownDoc = value; calls.push(['cooldown-save']); } } });
  await cooldowns.trip({ deviceId: 'screen-a', kind: 'break', score: 3 });
  const diagnostics = hit('diagnostics', () => ({ mode: 'configured', enforcement: { writer: 'refused', consumers: [], incidents: [] } }));
  const registry = new ServiceCredentialRegistry({
    repository: new YamlServiceCredentialStore({ householdIds: () => ['home'], dataService: { household: { resolvePath: key => join(root, key) } } }),
    secrets: new NodeServiceCredentialSecrets(), runManagementAuthorized: (_, effect) => effect(), now: clock.now,
  });
  const keys = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const stationCookie = async (id, permissions) => {
    const { credential: claim } = await registry.issue({ ctx: { householdId: 'home' }, householdId: 'home',
      credentialId: id, id, kind: 'device', usages: ['station'],
      grants: permissions.map(([action, app]) => deviceGrant(action, 'app', app, { kind: 'device', id })) });
    await registry.redeemStation({ householdId: 'home', claim, publicKey: keys.publicKey.export({ type: 'spki', format: 'der' }).toString('base64') });
    const { challenge } = await registry.stationChallenge({ householdId: 'home', credentialId: id });
    const { credential } = await registry.stationSession({ householdId: 'home', challenge,
      signature: sign('sha256', Buffer.from(challenge), keys.privateKey).toString('base64') });
    return '__Host-dayside_station=' + credential;
  };
  const good = await stationCookie('screen-a', ['piano', 'fitness', 'school'].flatMap(app =>
    ['activity.record', 'room.view'].map(action => [action, app])));
  const partial = await stationCookie('partial', [['activity.record', 'fitness']]);
  const roomOnly = await stationCookie('room-only', [['room.view', 'fitness']]);
  const reader = generateKeyPairSync('ed25519');
  const activitySeats = createRoomActivities({ clock: clock.now, runtime: {
    delegation: { snapshot: () => ({ revision: 1, homes: [{ householdId: 'home' }] }),
      member: (_state, id) => id === 'fixture-person' ? { householdId: 'home', revision: 1 } : null },
  }, dataService: { household: { readStrictEntry: () => ({ value: { piano: { gates: [] }, fitness: { gates: [] }, school: { gates: [] },
    readerKey: reader.publicKey.export({ type: 'spki', format: 'pem' }) } }) } } });
  const issue = vi.spyOn(activitySeats, 'issueRoomSeat');
  const stationOrigin = 'https://station.example';
  const f = await deviceFixture({
    stationRegistry: { verifyStation: registry.verifyStation.bind(registry) },
    async beforeCompile({ app, grants, credentialGrants }) {
      for (const [suffix, type] of [['ambience', 'device-ambient'], ['presence', 'device']]) {
        const grant = deviceGrant('device.read', type, 'screen-a');
        grants.push(grant); credentialGrants.push(grant);
        const previous = calls.length;
        const head = await request(app).head('/api/v1/device/screen-a/' + suffix).set({ Authorization: 'Bearer fixture-proof', 'X-Dayside-Device': 'fleet:screen-a' });
        expect(head.status, 'legacy ' + suffix + ' HEAD').toBe(403);
        expect(calls).toHaveLength(previous);
        grants.pop(); credentialGrants.pop();
      }
    },
    beforeGate(app, { registry, runtime, appRoutes }) {
      app.use('/api/v1', roomAccess({ registry, stationOrigin, installationHousehold: 'home', scopedAuth: runtime, appRoutes, activitySeats }));
    },
    mount(app) {
      app.use('/api/v1/device', createDeviceRouter({ fleetService, presenceService, sessionService, screenService, dispatchService,
        phoneInbox, startStatusService, ambienceRuntime: ambient }));
      app.use('/api/v1/admin/household', createAdminHouseholdRouter({ householdAdminService: {},
        shutdownDiagnostics: { householdId: 'home', read: diagnostics }, kioskCooldowns: cooldowns }));
    },
  });
  expect(f.rows).toHaveLength(54);
  const before = calls.length;
  const base = '/api/v1/device';
  const path = base + '/screen-a';
  await f.send('GET', path + '/on').expect(403);
  await f.send('GET', base + '/playing').expect(403);
  f.grant('device.read', 'device', 'screen-a');
  await f.send('GET', base + '/playing').expect(403);
  expect(calls).toHaveLength(before);
  for (const [action, type, id] of [
    ['device.read', 'fleet', 'home'], ['device.read', 'device-storage', 'screen-a'], ['device.read', 'device-ambient', 'screen-a'],
    ['device.control.read', 'device', 'screen-a'], ['device.control.write', 'device', 'screen-a'],
    ['device.control.write', 'device-media', 'screen-a'], ['device.control.write', 'device-audio', 'screen-a'],
  ]) f.grant(action, type, id);
  const reads = ['', '/config', '/playing', '/self/input', '/screen-a', '/screen-a/ambience', '/screen-a/keeps',
    '/screen-a/presence', '/screen-a/session', '/screen-a/start-status', '/screen-a/volume', '/screen-a/screen/override'];
  for (const suffix of reads) {
    const url = base + suffix;
    f.validate('GET', url.replace('/screen-a', '/:deviceId'), await f.send('GET', url).expect(200));
    const prior = calls.length;
    const status = (await f.send('HEAD', url)).status;
    if (['/screen-a/ambience', '/screen-a/presence'].includes(suffix)) {
      expect(status, url).toBe(403);
      expect(calls).toHaveLength(prior);
      const contract = f.compiled.openApi.paths[url.replace('/screen-a', '/{deviceId}')].head;
      expect.soft(contract.responses, url).not.toHaveProperty('200');
      expect.soft(contract.responses['403'].description, url).toMatch(/exact.*grant/i);
    } else expect(status, url).toBe(200);
  }
  const remote = await f.send('GET', path + '/session?view=remote').expect(200);
  expect(remote.body.currentItem).not.toHaveProperty('surround');
  online = false;
  f.validate('GET', base + '/:deviceId/session', await f.send('GET', path + '/session').expect(503));
  online = true;
  for (const [suffix, contractSuffix] of [['on', 'on'], ['off', 'off'], ['toggle', 'toggle'], ['screen/toggle', 'screen/toggle'],
    ['screen/on', 'screen/:state'], ['volume/+', 'volume/:level'], ['audio/speaker', 'audio/:audioDevice'], ['load?play=plex:1', 'load']]) {
    f.validate('GET', base + '/:deviceId/' + contractSuffix, await f.send('GET', path + '/' + suffix).expect(200));
    await f.send('HEAD', path + '/' + suffix).expect(200);
  }
  for (const [method, suffix, payload] of [
    ['POST', 'screen/override', { state: 'on', minutes: 10 }], ['DELETE', 'screen/override', undefined],
    ['POST', 'screen/suppress-wake', { minutes: 15 }], ['POST', 'volume/boost', { level: 85, minutes: 5 }],
    ['DELETE', 'volume/boost', undefined], ['POST', 'load', { mode: 'adopt', snapshot, dispatchId: 'fixture-dispatch' }],
  ]) f.validate(method, base + '/:deviceId/' + suffix, await f.send(method, path + '/' + suffix, payload).expect(200), payload);
  expect(level).toBe(70);
  expect(calls.some(call => call[0] === 'adopt')).toBe(true);
  const effects = calls.length;
  await f.send('GET', base + '/other/on').expect(403);
  await f.send('GET', path + '/on?display=other').expect(403);
  await f.send('GET', path + '/load?unexpected=fixture').expect(403);
  await f.send('GET', path + '/audio/speaker').set('X-Dayside-Device', 'fleet:other').expect(403);
  await f.send('POST', path + '/screen/override', { state: 'off', householdId: 'foreign' }).expect(403);
  expect(calls).toHaveLength(effects);
  const shutdown = '/api/v1/admin/household/shutdown';
  const admin = { admin: true };
  await f.send('GET', shutdown + '/status', undefined, admin).expect(403);
  f.grant('admin.shutdown.read', 'router', 'household', f.account);
  f.grant('admin.shutdown.write', 'device', 'screen-a', f.account);
  for (const suffix of ['/status', '/cooldowns']) {
    f.validate('GET', shutdown + suffix, await f.send('GET', shutdown + suffix, undefined, admin).expect(200));
    await f.send('HEAD', shutdown + suffix, undefined, admin).expect(200);
  }
  const release = shutdown + '/cooldowns/screen-a/release';
  const stored = structuredClone(cooldownDoc);
  await f.send('POST', release, undefined, admin).set('test-sub', 'other').expect(403);
  await f.send('POST', release, undefined, admin).set('test-home', 'foreign').expect(403);
  expect(cooldownDoc).toEqual(stored);
  f.validate('POST', shutdown + '/cooldowns/:deviceId/release', await f.send('POST', release, undefined, admin).expect(200));
  expect(cooldownDoc.devices['screen-a'].released_by).toBe('adult');
  const seat = (app, cookie = good, payload = {}) => request(f.result).post('/api/v1/' + app + '/activity/seat')
    .set({ Host: 'station.example', Origin: stationOrigin, 'X-Forwarded-Proto': 'https', Cookie: cookie }).send(payload);
  await seat('fitness', partial).expect(403);
  await seat('fitness', roomOnly).expect(403);
  await seat('fitness').set('Origin', 'https://foreign.example').expect(403);
  await seat('fitness').set('as', 'adult').expect(403);
  expect(issue).not.toHaveBeenCalled();
  for (const app of ['piano', 'fitness', 'school']) {
    const res = await seat(app).expect(200);
    f.validate('POST', '/api/v1/' + app + '/activity/seat', res, {});
  }
  const payload = JSON.stringify({ purpose: 'dayside.activity', hostId: 'home', stationId: 'screen-a', activityId: 'fitness',
    participantId: 'fixture-person', revision: 1, proof: 'verified', eventId: 'fixture-event', expiresAt: now + 30000 });
  const evidence = { payload, signature: sign(null, Buffer.from(payload), reader.privateKey).toString('base64url') };
  f.validate('POST', '/api/v1/fitness/activity/seat', await seat('fitness', good, evidence).expect(200), evidence);
  await seat('fitness', good, { ...evidence, payload: payload.replace('fixture-event', 'other-event') }).expect(403);
  await seat('fitness', good, { participantId: 'forged' }).expect(403);
  const stationGet = suffix => request(f.result).get(path + suffix).set({
    Host: 'station.example', 'X-Forwarded-Proto': 'https', Cookie: good,
  });
  const projection = await stationGet('').expect(200);
  expect(projection.body).toEqual({ content: { screenOn } });
  f.validate('GET', base + '/:deviceId', projection);
  const oldScreenState = screenOn;
  await stationGet('/screen/off').set('Origin', 'https://foreign.example').expect(403);
  expect(screenOn).toBe(oldScreenState);
  f.validate('GET', base + '/:deviceId/screen/:state', await stationGet('/screen/off').set('Origin', stationOrigin).expect(200));
  expect(screenOn).toBe(false);
  const beforeStationHead = calls.length;
  for (const [suffix, contractSuffix] of [
    ['', ''], ['/screen/on', '/screen/{state}'], ['/screen/off', '/screen/{state}'],
    ['/screen/override', '/screen/override'],
  ]) {
    await request(f.result).head(path + suffix).set({
      Host: 'station.example', 'X-Forwarded-Proto': 'https', Origin: stationOrigin, Cookie: good,
    }).expect(403);
    const contract = f.compiled.openApi.paths[base + '/{deviceId}' + contractSuffix];
    expect.soft(contract.head.security, suffix).toEqual([{ device: [] }]);
    expect.soft(contract.get.security, suffix).toContainEqual({ stationCookie: [] });
  }
  expect(calls).toHaveLength(beforeStationHead);
  expect(screenOn).toBe(false);
  await registry.revoke({ ctx: { householdId: 'home' }, householdId: 'home', credentialId: 'screen-a', expectedVersion: 2 });
  await seat('fitness').expect(401);
  expect(issue).toHaveBeenCalledTimes(6);
  f.revoke();
  await f.send('GET', path + '/on').expect(403);
  await f.send('POST', release, undefined, admin).expect(403);
});

import { householdFixture } from '../tests/_lib/api-contract/householdFixture.mjs';

it('preserves installed household roster/profile mirrors and installation-owner device and console checks', async () => {
  const f = await householdFixture();
  const root = '/api/v1/admin/household';
  const consolePath = root + '/devices/tablet/console';
  const consoleRoute = root + '/devices/{deviceId}/console';
  for (const [path, template] of [[root, root], [root + '/members/member', root + '/members/{username}'], [root + '/devices', root + '/devices'],
    [root + '/devices/tablet', root + '/devices/{deviceId}'], ['/api/v1/household/roster', '/api/v1/household/roster'],
    ...['status', 'settings', 'session'].map(path => [consolePath + '/' + path, consoleRoute + '/' + path])]) {
    await f.invoke('get', path, template);
    await f.invoke('head', path, template);
  }
  const screenshot = await f.invoke('get', consolePath + '/screenshot', consoleRoute + '/screenshot');
  expect(screenshot.headers['content-type']).toContain('image/png');
  expect(screenshot.headers['x-captured-at']).toBe('2026-11-25T20:00:00.000Z');
  await f.invoke('head', consolePath + '/screenshot', consoleRoute + '/screenshot');
  await f.invoke('put', root, root, { name: 'Updated' });
  await f.invoke('post', root + '/members', root + '/members', { username: 'new-member', display_name: 'New Member' }, 201);
  await f.invoke('put', root + '/members/member', root + '/members/{username}', { display_name: 'Updated Member' });
  await f.invoke('delete', root + '/members/removed', root + '/members/{username}');
  const mirror = f.config();
  await f.call.put(root).send({ head: 'member' }).expect(403);
  await f.call.put(root + '/members/member').send({ email: 'fixture@example.invalid' }).expect(403);
  await f.call.post(root + '/members').send({ username: 'unknown', display_name: 'Unknown' }).expect(403);
  await f.call.delete(root + '/members/member').expect(403);
  expect(f.config()).toEqual(mirror);
  await f.invoke('post', root + '/devices', root + '/devices', { id: 'fixture', type: 'android' }, 201);
  await f.invoke('put', root + '/devices/fixture', root + '/devices/{deviceId}', { name: 'Fixture' });
  await f.invoke('delete', root + '/devices/fixture', root + '/devices/{deviceId}');
  await f.invoke('post', consolePath + '/actions/set-brightness', consoleRoute + '/actions/{action}', { level: 60 });
  await f.invoke('put', consolePath + '/settings/display.brightness', consoleRoute + '/settings/{key}', { value: 60 });
  const unlock = { for: 'member', experience: { kind: 'game', ref: 'fixture-game' }, durationMs: 60000 };
  await f.invoke('post', consolePath + '/session', consoleRoute + '/session', unlock);
  await f.invoke('get', consolePath + '/session', consoleRoute + '/session');
  await f.invoke('post', consolePath + '/session/end', consoleRoute + '/session/end');
  const before = { config: f.config(), writes: f.writes.length, effects: structuredClone(f.effects) };
  await f.invoke('put', consolePath + '/settings/control.token', consoleRoute + '/settings/{key}', { value: 'denied' }, 400);
  await f.invoke('post', consolePath + '/session', consoleRoute + '/session', { ...unlock, for: 'foreign' }, 400);
  f.state.idle = false;
  await f.invoke('post', consolePath + '/actions/drill-kiosk-loss', consoleRoute + '/actions/{action}', {}, 409);
  f.state.installationOwner = false;
  await f.call.delete(root + '/devices/tablet').expect(403);
  await f.call.get(consolePath + '/screenshot').expect(403);
  await f.call.head(consolePath + '/screenshot').expect(403);
  await f.call.post(consolePath + '/actions/refresh').send({}).expect(403);
  f.state.installationOwner = true;
  f.state.actor = 'admin';
  await f.call.put(root).send({ name: 'Denied' }).expect(403);
  await f.call.delete(root + '/devices/tablet').expect(403);
  f.state.actor = 'owner';
  f.state.current = false;
  await f.call.post(consolePath + '/session').send(unlock).expect(403);
  expect({ config: f.config(), writes: f.writes.length, effects: f.effects }).toEqual(before);
});
