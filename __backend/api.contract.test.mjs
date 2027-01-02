import { observeOutcome } from '../tests/_lib/api-contract/observeOutcome.mjs';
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
import { PageRenditionService } from '../__capabilities/content-catalog/server/application/proxy/PageRenditionService.mjs';
import { RemoteThumbnailService } from '../__capabilities/content-catalog/server/application/proxy/RemoteThumbnailService.mjs';
import { PlaybackAudiencePolicy } from '../__app_modules/media/media-library/server/application/PlaybackAudiencePolicy.mjs';

// Each mounted contract can issue dozens of sequential HTTP requests. Use the
// same wall-clock ceiling as the Director contract on shared build hosts.
vi.setConfig({ testTimeout: 120_000 });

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
    const cachedImages = new Map();
    const cacheWrites = [];
    const imageResource = { ...resource, mimeType: 'image/jpeg' };
    const storeImage = key => { cachedImages.set(key, imageResource); cacheWrites.push(key); };
    const composite = new CompositeHeroService({
      cache: { findComposite: ({ bookId }) => cachedImages.get(bookId), storeComposite: ({ bookId }) => storeImage(bookId) },
      source: { loadImages: async () => ({ buffers: [artifact] }) }, render: async () => artifact,
    });
    const pageImage = { kind: 'page', contentType: 'image/jpeg', contentLength: artifact.length,
      read: async () => artifact, open: () => Readable.from([artifact]) };
    const pages = new PageRenditionService({
      cache: { findPageRendition: ({ bookId, page, width }) => cachedImages.get(`${bookId}/${page}/${width}`),
        storePageRendition: ({ bookId, page, width }) => storeImage(`${bookId}/${page}/${width}`) },
      source: { pageCount: async () => ({ kind: 'found', pageCount: 2 }), openPage: async () => pageImage },
      render: async () => artifact, logger: {},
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
          pageRenditionService: { get: hit('page', input => pages.get(input)) },
          getSubtitleSidecar: { execute: hit('subtitle', () => ({ kind: 'found', vtt: 'WEBVTT\n' })) },
          remoteThumbnailService: { get: hit('thumbnail', path => thumbnails.get(path)) },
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
    expect(observations.rows).toHaveLength(494);
    expect(observations.rows.filter(row => row.action)).toHaveLength(46);
    const [manifest] = loadContractManifests(['__backend']);
    const { declaration, errors } = expandContractManifest({ ...manifest, permissions: manifest.permissions.filter(p => ['media.play', 'proxy.read'].includes(p.id)), operations: [],
      operationGroups: manifest.operationGroups.filter(group => group.defaults.surfaceId === 'http.proxy') });
    expect(errors).toEqual([]);
    expect(declaration.operations).toHaveLength(494);
    const compiled = compileContracts({ catalog, manifests: [declaration], rows: observations.rows });
    expect(compiled.issues).toEqual([]);
    expect(compiled.operations).toHaveLength(494);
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
    expect(serialized.rows).toHaveLength(494);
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
      const proxyId = method => ['proxy', provider, suffix ? 'nested' : 'base', method].join('.');
      for (const method of ['get', 'head']) {
        const before = effects.length;
        observeOutcome(proxyId(method), 'positive', await send(method, playbackTarget).expect(200));
        expect(effects.length).toBe(before + 1);
        observeOutcome(proxyId(method), 'invalid-context', await send(method, playbackTarget, false).expect(403));
        observeOutcome(proxyId(method), 'denied', await send(method, playbackTarget + (suffix ? '&changed=1' : '?changed=1')).expect(403));
        expect(effects.length).toBe(before + 1);
      }
      const before = effects.length;
      for (const method of refusalMethods) {
        observeOutcome(proxyId(method), 'refused', await send(method, playbackTarget).expect(403, 'Forbidden'));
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
      ['/komga/page/book/1?w=900', 'page'],
      ['/local-content/stream/talk/item', 'local-content'], ['/media/item', 'media'],
      ['/media/stream/item', 'media.stream'], ['/plex/subtitles/123/456', 'subtitle'],
      ['/retroarch/thumbnail/item', 'thumbnail'], ['/stream?src=https%3A%2F%2Fexample.invalid%2Fvideo', 'stream'],
    ];
    for (const [target, port] of routes) for (const method of ['get', 'head']) {
      playbackTarget = target;
      const route = { composite: 'komga.composite', page: 'komga.page', thumbnail: 'retroarch.thumbnail', subtitle: 'plex.subtitle' }[port] ?? port;
      const id = 'proxy.' + route + '.' + method;
      const before = effects.length;
      observeOutcome(id, 'positive', await send(method, target).expect(200));
      expect(effects.slice(before)).toEqual([{ port }]);
      const beforeRefusal = structuredClone(cacheWrites);
      proxyGrant = false;
      observeOutcome(id, 'denied', await send(method, target).expect(403));
      proxyGrant = true;
      observeOutcome(id, 'invalid-context', await send(method, target, false).expect(403));
      expect(effects.length).toBe(before + 1);
      expect(cacheWrites).toEqual(beforeRefusal);
    }
    expect(cacheWrites).toEqual(['book', 'book/1/1200', 'item']);
    // A page past the end of the book is an error status, with nothing written.
    playbackTarget = '/komga/page/book/3?w=900';
    await send('get', playbackTarget).expect(404, { error: 'Page not found', bookId: 'book', page: '3' });
    await send('head', playbackTarget).expect(404);
    expect(cacheWrites).toEqual(['book', 'book/1/1200', 'item']);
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
  expect(permission.operations).toHaveLength(17);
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
  ].includes(operation.action))).toHaveLength(60);
  // Which of two screens is in charge tells nobody more than reading the device does.
  expect(declaration.operations.filter(({ operation }) => operation.endsWith(' /api/v1/device/:deviceId/screens'))
    .map(({ action, access }) => [action, access])).toEqual([['device.read', 'protected'], ['device.read', 'protected']]);
});

import { ScreenGrantService } from '#apps/devices/services/ScreenGrantService.mjs';
import { deviceFixture, deviceGrant } from '../tests/_lib/api-contract/deviceFixture.mjs';
import { createDeviceRouter } from '#api/v1/routers/device.mjs';
import { createAdminHouseholdRouter } from '#api/v1/routers/admin/household.mjs';
import { DeviceFleetControlService } from '#apps/devices/services/DeviceFleetControlService.mjs';
import { DeviceScreenControlService } from '#apps/devices/services/DeviceScreenControlService.mjs';
import { ScreenOverrideService } from '#apps/devices/services/ScreenOverrideService.mjs';
import { ScreenSwitches } from '#apps/devices/services/ScreenSwitches.mjs';
import { ScreenSwitchControlService } from '#apps/devices/services/ScreenSwitchControlService.mjs';
import { DeviceActivityService } from '#apps/devices/services/DeviceActivityService.mjs';
import { DispatchIdempotencyService } from '#apps/devices/services/DispatchIdempotencyService.mjs';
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
  const capabilities = { deviceControl: true, contentControl: true, osControl: true, videoCall: false, screen: true, volume: 'explicit', audioDevice: true };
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
      device: id => (id === 'screen-a' ? { bluetooth_input: { keyboards: ['fixture'] } } : null),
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
  const screensView = { screens: [{ id: 'tv', name: 'TV', page: 'screen-a', power: 'on', role: 'main' }, { id: 'desk', name: 'Desk', page: 'screen-b', power: 'on', role: 'sidecar' }],
    companion: null, epoch: 'boot', revision: 1, ready: true };
  const screenPairs = { view: hit('screens', () => screensView),
    answer: id => (id === 'screen-a' ? { lead: true, other: 'screen-b', displays: [], epoch: 'boot', revision: 1, ready: true } : null) };
  const screenGrants = new ScreenGrantService({ householdId: 'home', answer: screenPairs.answer,
    clock: { epoch: () => clockTime, elapsed: () => clockTime - now } });
  screenGrants.changeOwner('screen-a', 'screen-a');
  const f = await deviceFixture({
    select: row => row.operation === 'POST /api/v1/device/:deviceId/piano/grant' || [
      'device.read', 'device.control.read', 'device.control.write', 'device.content-trim.write',
      'activity.record', 'admin.shutdown.read', 'admin.shutdown.write',
    ].includes(row.action),
    stationRegistry: { verifyStation: registry.verifyStation.bind(registry) },
    async beforeCompile({ app, grants, credentialGrants }) {
      for (const [suffix, type, readCall] of [['ambience', 'device-ambient', 'ambient'], ['presence', 'device', 'presence'], ['screens', 'device', 'screens']]) {
        const grant = deviceGrant('device.read', type, 'screen-a');
        const url = '/api/v1/device/screen-a/' + suffix;
        const head = (credential = 'fixture-proof') => request(app).head(url).set({ Authorization: 'Bearer ' + credential, 'X-Dayside-Device': 'fleet:screen-a' });
        const previous = calls.length;
        await head().expect(403);
        grants.push(grant);
        await head().expect(403);
        credentialGrants.push(grant);
        await request(app).head(url).expect(403);
        await head('wrong').expect(403);
        expect(calls).toHaveLength(previous);
        await request(app).get(url).set({ Authorization: 'Bearer fixture-proof', 'X-Dayside-Device': 'fleet:screen-a' }).expect(200);
        const getCalls = calls.slice(previous);
        expect(getCalls).toHaveLength(1);
        expect(getCalls[0][0]).toBe(readCall);
        const response = await head().expect(200);
        expect(response.text).toBeUndefined();
        expect(calls.slice(previous + 1)).toEqual(getCalls);
        grants.pop();
        const after = calls.length;
        await head().expect(403);
        expect(calls).toHaveLength(after);
        credentialGrants.pop();
      }
    },
    beforeGate(app, { registry, runtime, appRoutes }) {
      app.use('/api/v1', roomAccess({ sharedScreen: sharedScreenPolicy, registry, installationHousehold: 'home', scopedAuth: runtime, appRoutes, activitySeats }));
    },
    mount(app) {
      app.use('/api/v1/device', createDeviceRouter({ fleetService, presenceService, sessionService, screenService, dispatchService,
        phoneInbox, startStatusService, ambienceRuntime: ambient,
        screenPairs, screenGrants }));
      app.use('/api/v1/admin/household', createAdminHouseholdRouter({ householdAdminService: {},
        shutdownDiagnostics: { householdId: 'home', read: diagnostics }, kioskCooldowns: cooldowns }));
    },
  });
  expect(f.rows).toHaveLength(61);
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
    '/screen-a/presence', '/screen-a/screens', '/screen-a/session', '/screen-a/start-status', '/screen-a/volume', '/screen-a/screen/override'];
  for (const suffix of reads) {
    const url = base + suffix;
    f.validate('GET', url.replace('/screen-a', '/:deviceId'), await f.send('GET', url).expect(200));
    const prior = calls.length;
    const head = await f.send('HEAD', url).expect(200);
    expect(head.text).toBeUndefined();
    const reader = { '/screen-a/ambience': 'ambient', '/screen-a/presence': 'presence', '/screen-a/screens': 'screens' }[suffix];
    if (reader) {
      expect(calls.slice(prior).map(call => call[0])).toEqual([reader]);
      const contract = f.compiled.openApi.paths[url.replace('/screen-a', '/{deviceId}')].head;
      expect(contract.responses['200'], url).toBeDefined();
      expect(contract.responses['200'].content, url).toBeUndefined();
      const deniedReads = calls.length;
      await f.send('HEAD', url, undefined, { proof: false }).expect(403);
      await f.send('HEAD', url).set('X-Dayside-Device', 'fleet:other').expect(403);
      expect(calls).toHaveLength(deniedReads);
    }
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
  // An administrator holds the action by membership; a denial by name still stops it.
  f.grants.push({ id: 'withheld', action: 'admin.shutdown.read', scope: 'household', effect: 'deny', grantee: f.account });
  await f.send('GET', shutdown + '/status', undefined, admin).expect(403);
  f.grants.pop();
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
  // Someone signed in on the screen is not the screen, and nothing else serves a seat.
  await seat('fitness').set('as', 'adult').expect(503);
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
  const screens = await stationGet('/screens').expect(200);
  expect(screens.body).toEqual(screensView);
  const claim = { op: 'claim', instanceId: 'one' };
  const grant = id => request(f.result).post(base + '/' + id + '/piano/grant').set({
    Host: 'station.example', 'X-Forwarded-Proto': 'https', Cookie: good, Origin: stationOrigin,
  }).send(claim);
  clockTime += 24000;
  await grant('screen-b').expect(403);
  const granted = await grant('screen-a').expect(200);
  f.validate('POST', base + '/:deviceId/piano/grant', granted, claim);
  const { sample } = f.compiled.openApi.paths[base + '/{deviceId}/piano/grant'].post.responses['200'].content['application/json'].examples;
  expect(sample.value.ttlMs).toBe(granted.body.ttlMs);
  await grant('screen-a').expect(409);
  f.validate('GET', base + '/:deviceId/screens', screens);
  for (const method of ['get', 'head']) {
    const headers = { Host: 'station.example', 'X-Forwarded-Proto': 'https', Cookie: good };
    const operation = f.compiled.openApi.paths[base + '/{deviceId}/screens'][method];
    expect(operation.security).toEqual([{ session: [] }, { device: [] }, { stationCookie: [] }]);
    await request(f.result)[method](base + '/screen-b/screens').set(headers).expect(403);
  }
  await request(f.result).head(path + '/screens').set({
    Host: 'station.example', 'X-Forwarded-Proto': 'https', Cookie: good,
  }).expect(200);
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
    expect.soft(contract.head.security, suffix).toEqual([{ session: [] }, { device: [] }]);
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
  const names = root + '/hardware-names';
  const key = 'usb:0fcf:1009:0a1b2c3d4e5f';
  expect((await f.invoke('get', names)).text).not.toContain('raw-serial');
  await f.invoke('head', names);
  const { body: named } = await f.invoke('put', names, names, { host: 'den-tv', key, name: 'North receiver' });
  expect(named.stations[0].equipment).toMatchObject([{ key, name: 'North receiver', label: 'Receiver A', connected: true }]);
  const spare = { host: null, key: 'usb:0fcf:1008:aaaabbbbcccc' };
  expect(named.stations.at(-1)).toMatchObject({ host: null, equipment: [{ key: spare.key, keyBasis: 'id', name: 'Spare receiver', connected: false }] });
  const { body: cleared } = await f.invoke('put', names, names, { ...spare, name: null });
  expect(cleared.stations.map(row => row.host)).toEqual(['den-tv']);
  await f.invoke('put', names, names, { host: 'den-tv', key: 'usb:0fcf:1009:RAW', name: 'x' }, 400);
  await f.invoke('put', names, names, { host: 'den-tv', key: 'usb:0fcf:1008', name: 'x' }, 404);
  const saves = f.writes.length;
  for (const actor of ['member', 'nobody']) {
    f.state.actor = actor;
    for (const method of ['get', 'head']) await f.call[method](names).expect(actor === 'member' ? 403 : 401);
    await f.call.put(names).send({ host: 'den-tv', key, name: 'Taken' }).expect(actor === 'member' ? 403 : 401);
  }
  f.state.actor = 'owner';
  expect(f.writes).toHaveLength(saves);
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

import { phoneOfflineBinding, phoneProgress } from '#api/v1/routers/device.mjs';
import { errorHandlerMiddleware } from '#system/http/middleware/index.mjs';
import { buildCommandEnvelope } from '#shared-contracts/media/envelopes.mjs';
import { PhoneInboxService } from '#apps/devices/services/PhoneInboxService.mjs';
import { DeviceSessionApiService } from '#apps/devices/services/DeviceSessionApiService.mjs';
import { DeviceContentDispatchService } from '#apps/devices/services/DeviceContentDispatchService.mjs';
import { DevicePlaybackPrepareService } from '#apps/devices/services/DevicePlaybackPrepareService.mjs';
import { PresenceStore } from '#adapters/devices/PresenceStore.mjs';
import { DevicePresenceService } from '#apps/devices/services/DevicePresenceService.mjs';
import { DeviceRecoveryService } from '#apps/devices/services/DeviceRecoveryService.mjs';
import { RecordPlaybackProgress } from '../__capabilities/playback/server/application/usecases/RecordPlaybackProgress.mjs';
import { MediaProgress } from '../__capabilities/content-catalog/server/domain/entities/MediaProgress.mjs';
import { AndroidExcursionGuard } from '#apps/devices/services/AndroidExcursionGuard.mjs';

const deviceWrites = row => ['device.write', 'device.manage.write', 'device.inbox.write', 'device.offline.write'].includes(row.action)
  && !['/nfc/admin', '/nfc/taps', '/otp/enroll', '/tablet-escape'].some(path => row.operation.endsWith(path));

it('retains live device and admin dispatch for the mounted command, inbox, storage and offline routes', async ({ onTestFinished }) => {
  const now = Date.now();
  const effects = [];
  const record = (kind, ...args) => effects.push([kind, ...args]);
  const store = new Map();
  const inbox = new PhoneInboxService({ clock: { now: () => now }, scheduler: { after: () => () => {} }, logger: {} });
  inbox.connect({ serves: id => id === 'screen-a', authorize: (id, token) => id === 'screen-a' && token === 'fixture-proof',
    publish: message => record('publish', message),
    store: { load: id => store.get(id) ?? null, save: (id, value) => { record('save', id); store.set(id, structuredClone(value)); } } });
  let commandResult = envelope => ({ ok: true, commandId: envelope.commandId, appliedAt: new Date(now).toISOString() });
  const snapshot = { sessionId: 'fixture', state: 'idle', currentItem: null, position: 0,
    queue: { items: [], currentIndex: -1, upNextCount: 0 }, config: { shuffle: false, repeat: 'off', shader: null, volume: 50 },
    meta: { ownerId: 'screen-a', updatedAt: new Date(now).toISOString() } };
  const sessionService = new DeviceSessionApiService({ logger: {}, sessionControl: {
    sendCommand(envelope) { record('command', envelope); return Promise.resolve(commandResult(envelope)); },
    claim(id, { commandId }) { record('claim', id); return { ok: true, commandId, snapshot, stoppedAt: new Date(now).toISOString() }; },
  } });
  const dispatchService = new DeviceContentDispatchService({ configuration: {}, logger: {} });
  const device = { reboot: () => { record('reboot'); return { ok: true }; },
    healAudioBridge: () => { record('heal'); return { ok: true, supported: true }; },
    prepareForContent: () => record('recover') };
  const devices = { get: id => id === 'screen-a' ? device : null };
  const fleetService = new DeviceFleetControlService({ devices, logger: {} });
  const recoveryService = new DeviceRecoveryService({ devices, scheduler: { wait: async () => {} }, logger: {} });
  const prepareService = new DevicePlaybackPrepareService({ configuration: { device: () => ({}) }, logger: {},
    clock: { now: () => now }, prewarm: { prewarm: async contentId => { record('prepare', contentId); return { status: 'ok', contentId }; } } });
  const presenceStore = new PresenceStore({ now: () => now, allowDeviceIds: ['screen-a'], logger: {} });
  const presenceService = new DevicePresenceService({ store: presenceStore });
  const excursionGuard = new AndroidExcursionGuard({ probeFor: () => ({}), policies: { 'fixture.settings': { allow: ['.Main'] } },
    kioskPackage: 'fixture.kiosk', scheduler: { every: () => { record('guard'); return () => {}; } }, logger: {} });
  const root = mkdtempSync(join(tmpdir(), 'device-offline-contract-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const registry = new ServiceCredentialRegistry({
    repository: new YamlServiceCredentialStore({ householdIds: () => ['home'], dataService: { household: { resolvePath: key => join(root, key) } } }),
    secrets: new NodeServiceCredentialSecrets(), runManagementAuthorized: (_, effect) => effect(), now: () => now,
    resolveMembership: (_, personId) => ({ active: true, personId, accountId: 'account-' + personId }),
  });
  await registry.issue({ ctx: { householdId: 'home' }, householdId: 'home', id: 'screen-a', credentialId: 'phone',
    kind: 'device', usages: ['phone-inbox'], grants: [deviceGrant('media.offline-progress', 'device', 'screen-a')] });
  const { credential } = await registry.bindOwner({ ctx: { householdId: 'home' }, householdId: 'home', credentialId: 'phone',
    expectedVersion: 1, expectedBindingRevision: 0, personId: 'adult' });
  let progressState = null;
  const progressRecorder = new RecordPlaybackProgress({
    contentCatalog: { resolveSource: () => null },
    mediaProgressMemory: { findProgress: async () => progressState, saveProgress: async value => { progressState = value; record('progress', value.contentId); } },
    createMediaProgress: props => new MediaProgress(props),
    nowTimestamp: () => '2026-01-01 00:00:00', nowEpoch: () => now, nowIso: () => new Date(now).toISOString(), logger: {},
  });
  const f = await deviceFixture({ select: deviceWrites, beforeGate(app, { runtime }) {
    runtime.catalog.registerAction({ id: 'media.offline-progress', scope: 'household', surfaces: ['service'], callerKinds: ['device'], proof: ['device'] });
    app.post('/api/v1/device/:deviceId/offline-binding', phoneOfflineBinding(registry));
    app.post('/api/v1/device/:deviceId/offline-progress', phoneProgress({ registry, householdId: 'home',
      runAuthorized: runtime.accessService.runAuthorized.bind(runtime.accessService),
      record: body => progressRecorder.execute(body),
    }));
  }, mount(app) {
    app.use('/api/v1/device', createDeviceRouter({ fleetService, sessionService, dispatchService, phoneInbox: inbox,
      presenceService, prepareService, recoveryService, excursionGuard,
      kioskFrictionTracker: { recordFriction: async input => record('friction', input) },
      ambienceRuntime: { configured: async () => true, service: { start: async input => { record('ambience', input); return { status: 'skipped', reason: 'occupied-or-unavailable' }; } } },
    }));
    app.use(errorHandlerMiddleware());
  } });
  expect(f.rows).toHaveLength(49);
  const base = '/api/v1/device';
  const target = base + '/screen-a';
  const template = base + '/:deviceId';
  const send = (method, suffix, body, status = 200, options, path = suffix) => f.send(method, target + suffix, body, options)
    .expect(status).then(response => {
      if (status !== 204 && method !== 'HEAD') f.validate(method, template + path, response, body);
      return response;
    });
  const initial = effects.length;
  await f.send('POST', target + '/session/transport', { action: 'pause', commandId: 'c1' }).expect(403);
  await f.send('POST', target + '/session/transport', { action: 'pause', commandId: 'c1' }, { proof: false }).expect(403);
  f.grants.push({ id: 'withheld', action: 'device.manage.write', scope: 'household', effect: 'deny', grantee: f.account });
  await f.send('POST', target + '/reboot', undefined, { admin: true }).expect(403);
  f.grants.pop();
  expect(effects).toHaveLength(initial);
  for (const type of ['device', 'device-storage', 'device-media', 'device-queue', 'device-ambient', 'device-handoff']) f.grant('device.write', type, 'screen-a');
  f.grant('device.manage.write', 'device', 'screen-a', f.account);
  f.grant('media.offline-progress', 'device', 'screen-a');
  // Even a workload with device.write needs the station page's credential here.
  await f.send('POST', target + '/piano/grant', { op: 'claim', instanceId: 'page' }).expect(403);
  const nullQuality = { quality: null, maxResolution: null, maxVideoResolution: null, maxVideoBitrate: null, transcode: null, adaptive: null };
  const commands = [
    ['POST', '/session/transport', { action: 'pause' }], ['POST', '/input', { action: 'navigate', direction: 'up' }],
    ['POST', '/reading', { action: 'turn', to: 'next' }], ['POST', '/reading', { action: 'goTo', page: 12 }],
    ['POST', '/session/queue/add', { contentId: 'plex:1' }, '/session/queue/:op'],
    ['POST', '/session/queue/add', { contentId: 'plex:1', ...nullQuality }, '/session/queue/:op'],
    ['POST', '/session/sleep-timer', { minutes: 15 }], ['POST', '/session/sleep-timer/cancel', {}],
    ['POST', '/session/sleep-timer/resume', {}], ['POST', '/session/put-back', { noteId: 'note' }],
    ['POST', '/session/countdown/cancel', {}], ['POST', '/session/countdown/start-now', {}],
    ['POST', '/session/tracks', { subtitle: 'off' }], ['POST', '/session/brief/close', {}],
    ['POST', '/session/quality', { contentId: 'plex:1', quality: { quality: '720' } }],
    ['POST', '/session/quality', { contentId: 'plex:1', quality: nullQuality }], ['POST', '/session/music-behind', { op: 'start', contentId: 'plex:1' }],
    ['PUT', '/session/shuffle', { enabled: true }], ['PUT', '/session/repeat', { mode: 'one' }],
    ['PUT', '/session/shader', { shader: null }], ['PUT', '/session/add-only', { enabled: true }],
    ['PUT', '/session/end-of-queue', { mode: 'stop' }], ['PUT', '/session/stop-after-current', { enabled: true }],
    ['PUT', '/session/volume', { level: 40 }], ['PUT', '/session/mix', { channel: 'master', step: 1 }],
    ['PUT', '/session/fit', { mode: 'fill' }], ['PUT', '/session/picture', { zoom: 2, x: 0.5, y: 0.25 }], ['PUT', '/session/fullscreen', { on: true }], ['PUT', '/session/rate', { rate: 1.25 }],
  ];
  for (const [index, [method, suffix, fields, path]] of commands.entries()) {
    await send(method, suffix, { commandId: 'command-' + index, ...fields }, 200, undefined, path);
  }
  const sentCommands = effects.filter(([kind]) => kind === 'command').map(([, envelope]) => envelope);
  expect(sentCommands).toHaveLength(commands.length);
  expect(sentCommands.filter(command => command.command === 'queue').at(-1).params).toEqual({ op: 'add', contentId: 'plex:1' });
  expect(sentCommands.filter(command => command.params?.action === 'set-quality').at(-1).params.quality).toEqual({});
  await send('POST', '/session/claim', { commandId: 'claim' });
  commandResult = envelope => ({ ok: true, commandId: envelope.commandId, handoff: { transferId: envelope.params.transferId, phase: 'starting' } });
  await send('POST', '/session/handoff', { commandId: 'handoff-status', params: { version: 1, op: 'status', transferId: 'transfer-1' } }, 202);
  commandResult = envelope => ({ ok: true, commandId: envelope.commandId, handoff: { transferId: envelope.params.transferId, phase: 'cancelled' } });
  await send('POST', '/session/handoff', { commandId: 'handoff-status-2', params: { version: 1, op: 'status', transferId: 'transfer-1' } });
  commandResult = envelope => ({ ok: true, commandId: envelope.commandId });
  await send('POST', '/session/item-action/action-1/cancel', undefined, 200, undefined, '/session/item-action/:operationId/:action');
  const cancelled = await send('POST', '/session/item-action/action-1/claim', undefined, 200, undefined, '/session/item-action/:operationId/:action');
  expect(cancelled.body).toEqual({ ok: false, code: 'ITEM_ACTION_CANCELLED' });
  await send('POST', '/prepare', { contentId: 'plex:1' });
  await send('POST', '/presence', { devices: [] });
  await send('POST', '/presence', { seq: 1, devices: [{ mac: '00:00:00:00:00:01', role: 'keyboard', connected: true }] });
  expect(presenceStore.get('screen-a').seq).toBe(1);
  await send('POST', '/excursion', { package: 'fixture.settings' }, 202);
  await send('POST', '/friction-ping', { kind: 'press' });
  await send('POST', '/ambience', { tier: 'art' });
  const queued = await send('POST', '/keep', { contentId: 'plex:1', installId: 'install-a' }, 202);
  expect(queued.body.queued.contentId).toBe('plex:1');
  expect(store.size).toBe(1);
  const waiting = inbox.keeps('screen-a').waiting.length;
  const beforeDenied = effects.length;
  await f.send('GET', target + '/commands?wait=0&installId=install-a', undefined, { proof: false }).expect(401);
  await f.send('GET', target + '/commands?wait=0&installId=install-a').set('Authorization', 'Bearer wrong').expect(401);
  const refusedHead = await f.send('HEAD', target + '/commands?wait=0&installId=install-a').set('Authorization', 'Bearer wrong').expect(401);
  expect(refusedHead.text).toBeUndefined();
  expect(inbox.keeps('screen-a').waiting).toHaveLength(waiting);
  expect(effects).toHaveLength(beforeDenied);
  const poll = await send('GET', '/commands?wait=0&installId=install-a', undefined, 200, undefined, '/commands');
  expect(poll.body.commands[0].commandId).toBe(queued.body.queued.commandId);
  await send('POST', '/ack', { commandId: queued.body.queued.commandId, ok: true }, 204);
  await send('POST', '/keeps', { installId: 'install-a', items: [{ contentId: 'plex:1', state: 'ready', bytes: 20 }] }, 204);
  expect(inbox.keeps('screen-a').kept['install-a'].items[0].state).toBe('ready');
  inbox.enqueue('screen-a', buildCommandEnvelope({ targetDevice: 'screen-a', commandId: 'remote-input', command: 'input',
    params: { action: 'navigate', direction: 'up' }, ts: new Date(now).toISOString() }));
  const inputPoll = await send('GET', '/commands?wait=0&installId=install-a', undefined, 200, undefined, '/commands');
  expect(inputPoll.body.commands[0]).toMatchObject({ command: 'input', params: { action: 'navigate', direction: 'up' } });
  const pollSchema = f.compiled.openApi.paths[base + '/{deviceId}/commands'].get.responses['200'].content['application/json'].schema;
  const invalidPoll = structuredClone(inputPoll.body);
  delete invalidPoll.commands[0].params.direction;
  expect(validateApiPayload(pollSchema, invalidPoll, f.compiled.openApi)).not.toEqual([]);
  const unkeep = await send('POST', '/unkeep', { contentId: 'plex:1' }, 202);
  const head = await send('HEAD', '/commands?wait=0&installId=install-a', undefined, 200);
  expect(head.text).toBeUndefined();
  expect(f.compiled.openApi.paths[base + '/{deviceId}/commands'].head.responses['200']).not.toHaveProperty('content');
  await send('POST', '/keep/cancel', { commandId: unkeep.body.queued.commandId });
  await send('POST', '/reboot', undefined, 200, { admin: true });
  await send('POST', '/recover', {}, 200, { admin: true });
  const healed = await f.send('POST', base + '/audio-bridge/heal', { deviceId: 'screen-a', force: true }, { admin: true }).expect(200);
  f.validate('POST', base + '/audio-bridge/heal', healed, { deviceId: 'screen-a', force: true });
  const offline = (suffix, body) => request(f.result).post(target + suffix)
    .set('X-Forwarded-Proto', 'https').set('Authorization', 'Bearer ' + credential).send(body);
  const binding = await offline('/offline-binding').expect(200);
  f.validate('POST', template + '/offline-binding', binding);
  const report = { type: 'plex', assetId: 'plex:1', seconds: 20, percent: 40 };
  const replay = (revision = binding.body.bindingRevision) => offline('/offline-progress', report)
    .set('X-Dayside-Binding-Revision', String(revision)).set('X-Dayside-Partition', binding.body.partition);
  f.validate('POST', template + '/offline-progress', await replay().expect(200), report);
  expect(progressState.spots['fleet:screen-a'].playhead).toBe(20);
  const before = effects.length;
  const identity = { ownerInstanceId: 'owner-1', sessionId: 'session-1', playbackRevision: 1, queueRevision: 1,
    contentId: 'plex:1', queueItemId: 'queue-1' };
  const receipt = { transferId: 'transfer-1', phase: 'started', destination: { kind: 'device', id: 'foreign', ownerInstanceId: 'owner-1' },
    identity, snapshotFingerprint: 'fixture-fingerprint', actualPosition: 10, liveEdge: false, receiptId: 'receipt-1' };
  await f.send('POST', target + '/session/handoff', { commandId: 'commit', params: { version: 1,
    op: 'commit-stop', transferId: 'transfer-1', expected: identity, destinationReceipt: receipt } }).expect(403);
  await replay(99).expect(403);
  expect(progressState.spots['fleet:screen-a'].playhead).toBe(20);
  const rebound = await registry.bindOwner({ ctx: { householdId: 'home' }, householdId: 'home', credentialId: 'phone',
    expectedVersion: 2, expectedBindingRevision: 1, personId: 'other-adult' });
  await offline('/offline-binding').expect(401);
  await replay().expect(403);
  const reboundBinding = request(f.result).post(target + '/offline-binding').set('X-Forwarded-Proto', 'https')
    .set('Authorization', 'Bearer ' + rebound.credential);
  const reboundLease = (await reboundBinding.expect(200)).body;
  expect(reboundLease.partition).not.toBe(binding.body.partition);
  const reboundReplay = lease => request(f.result).post(target + '/offline-progress').set('X-Forwarded-Proto', 'https')
    .set('Authorization', 'Bearer ' + rebound.credential).set('X-Dayside-Binding-Revision', String(lease.bindingRevision))
    .set('X-Dayside-Partition', lease.partition).send({ ...report, seconds: 30, percent: 60 });
  await reboundReplay(binding.body).expect(403);
  await registry.revoke({ ctx: { householdId: 'home' }, householdId: 'home', credentialId: 'phone', expectedVersion: 3 });
  await reboundReplay(reboundLease).expect(403);
  await request(f.result).post(target + '/offline-binding').set('X-Forwarded-Proto', 'https')
    .set('Authorization', 'Bearer ' + rebound.credential).expect(401);
  expect(progressState.spots['fleet:screen-a'].playhead).toBe(20);
  f.policyAvailable(false);
  const unavailable = await f.send('POST', target + '/session/item-action/action-1/cancel').expect(503);
  expect(unavailable.text).toBe('Service Unavailable');
  const unavailableSchema = f.compiled.openApi.paths[base + '/{deviceId}/session/item-action/{operationId}/{action}'].post.responses['503'].content['text/plain']?.schema;
  expect(unavailableSchema).toBeDefined();
  expect(validateApiPayload(unavailableSchema, unavailable.text, f.compiled.openApi)).toEqual([]);
  f.policyAvailable(true);
  await f.send('POST', base + '/foreign/session/transport', { action: 'pause', commandId: 'c2' }).expect(403);
  await f.send('POST', target + '/session/transport', { action: 'pause', commandId: 'c2', origin: { kind: 'device', id: 'other' } }).expect(403);
  // An administrator's reach is every device of the household, so one that does not exist is simply not found.
  await f.send('POST', base + '/foreign/reboot', undefined, { admin: true }).expect(404);
  const invalid = { commandId: 'bad', level: -1 };
  const schema = f.compiled.openApi.paths[base + '/{deviceId}/session/volume'].put.requestBody.content['application/json'].schema;
  expect(validateApiPayload(schema, invalid, f.compiled.openApi)).not.toEqual([]);
  await f.send('PUT', target + '/session/volume', invalid).expect(400);
  for (const [method, suffix, body] of [
    ['POST', '/session/sleep-timer', { commandId: 'bad', minutes: 15, atEnd: 'item' }],
    ['POST', '/reading', { commandId: 'bad', action: 'turn', to: 'in' }], ['POST', '/reading', { commandId: 'bad', action: 'goTo', page: 0 }],
    ['POST', '/session/quality', { commandId: 'bad', contentId: 'plex:1', quality: '720' }],
    ['PUT', '/session/mix', { commandId: 'bad', channel: 'master', level: 10, step: 1 }],
  ]) {
    const operation = f.compiled.openApi.paths[base + '/{deviceId}' + suffix][method.toLowerCase()];
    expect(validateApiPayload(operation.requestBody.content['application/json'].schema, body, f.compiled.openApi)).not.toEqual([]);
    await f.send(method, target + suffix, body).expect(400);
  }
  for (const [suffix, path, payload, message] of [
    ['/session/quality', '/session/quality', { commandId: 'bad', contentId: 'plex:1', quality: '720' }, 'quality: expected an overrides object'],
    ['/session/queue/add', '/session/queue/{op}', { commandId: 'bad', contentId: 'plex:1', maxVideoBitrate: 0 }, 'maxVideoBitrate: expected a positive integer in kbps'],
  ]) {
    const response = await f.send('POST', target + suffix, payload).expect(400);
    expect(response.body).toEqual({ ok: false, error: { type: 'TypeError', message, code: 'VALIDATION' }, traceId: expect.any(String) });
    const schema = f.compiled.openApi.paths[base + '/{deviceId}' + path].post.responses['400'].content['application/json'].schema;
    expect(validateApiPayload(schema, response.body, f.compiled.openApi)).toEqual([]);
    expect(validateApiPayload(schema, { ...response.body, error: { code: 'VALIDATION' } }, f.compiled.openApi)).not.toEqual([]);
  }
  expect(effects).toHaveLength(before);
});

import { createDevicePackages, createStationOptions } from '#composition/modules/deviceCommands.mjs';
import { runWithRequestContext } from '#system/runtime/requestContext.mjs';
import { verifyRegisteredOwnerContract } from '../tests/_lib/api-contract/verifyOwnerContract.mjs';
import { stationRouter } from '#api/v1/routers/device.mjs';
import { stationIngress } from '#api/middleware/screenIdentityResolver.mjs';
import { markHttpMiddleware } from '#system/http/terminalHttpMount.mjs';
import { requestContextTarget } from '#system/http/middleware/requestContext.mjs';
import { checkApiContracts } from '../scripts/access/check-api-contracts.mjs';
import * as sharedScreenPolicy from '#apps/auth/sharedScreen.mjs';

const stationBase = '/api/v1/device/station';
const stationPaths = ['challenge', 'pair', 'redeem', 'session', 'report', 'package'];
const stationAction = 'device.enrollment.write';
const stationPolicies = {
  challenge: 'station-bootstrap-challenge',
  pair: 'station-bootstrap-pairing',
  redeem: 'station-bootstrap-claim',
  session: 'station-bootstrap-signature',
  report: 'station-report-session',
  package: 'station-report-session',
};

async function stationContractFixture(registry, { options, replace, alias = stationBase, enforce = true, ingress = 'genuine' } = {}) {
  const catalog = new ActionCatalog();
  const runtime = { catalog, routes: { enabledFor: () => true } };
  const result = await captureExpressAssembly({ Router: express.Router, catalog,
    policyRuntime: () => ({ runtime, primary: 'home', enforce }),
    assemble() {
      const app = express().set('trust proxy', 'loopback');
      app.use(express.json(), (req, _res, next) => {
        req.householdId = req.get('test-household') ?? 'home';
        next();
      });
      const router = stationRouter(registry, options);
      if (replace) {
        const layer = router.stack.find(row => row.route.path === '/' + replace);
        layer.route.stack[0].handle = (_req, res) => res.sendStatus(200);
      }
      const gate = stationIngress('https://station.example');
      if (ingress === 'omit') app.use(alias, router);
      else if (ingress === 'substitute') app.use(alias, markHttpMiddleware((_req, _res, next) => next()), router);
      else if (ingress === 'wrapper') {
        const substitute = markHttpMiddleware((_req, _res, next) => next());
        substitute[requestContextTarget] = gate;
        app.use(alias, substitute, router);
      }
      else if (ingress === 'after') app.use(alias, router, gate);
      else if (ingress === 'mismatch') { app.use(alias + '-other', gate); app.use(alias, router); }
      else app.use(alias, gate, router);
      app.use(errorHandlerMiddleware());
      return app;
    } });
  const rows = inventory({ mounted: result.mounted, registrations: catalog.inventory() }).rows;
  const [manifest] = loadContractManifests(['__backend']);
  const { declaration, errors } = expandContractManifest(manifest);
  expect(errors).toEqual([]);
  const selected = { ...declaration, permissions: declaration.permissions.filter(p => p.id === stationAction || (options && p.id.startsWith('device.hardware.'))),
    operations: declaration.operations.filter(op => op.action === stationAction || (options && op.action?.startsWith('device.hardware.'))) };
  const compile = (manifests = [selected], observed = rows) => compileContracts({ catalog, manifests, rows: observed });
  return { ...result, rows, catalog, selected, compile, runtime };
}

it('attests exactly the mounted station body-proof commands, rejecting substituted registration and security metadata', async () => {
  const f = await stationContractFixture({});
  expect(f.rows).toHaveLength(stationPaths.length);
  for (const name of stationPaths) {
    const selector = 'POST ' + stationBase + '/' + name;
    const observation = f.rows.find(row => row.operation === selector);
    const binding = { owner: 'device', kind: 'command', action: stationAction, effectTarget: stationAction,
      conditionalPolicy: stationPolicies[name], surfaceId: 'http.device', channel: 'http', operation: selector };
    expect(observation).toMatchObject({ sourceOwner: '__backend', source: '__backend/src/4_api/v1/routers/device.mjs',
      action: stationAction, stationIngress: true, mountedBinding: binding, registeredBinding: binding });
  }
  const compiled = f.compile();
  expect(compiled.issues).toEqual([]);
  expect(compiled.permissions).toHaveLength(1);
  expect(compiled.permissions[0]).toMatchObject({ id: stationAction, scope: 'system', defaultRoles: [], sensitive: true,
    effects: ['read', 'write', 'provision'] });
  expect(f.catalog.action(stationAction)).toMatchObject({ scope: 'system', proof: ['open'], surfaces: ['browser'], callerKinds: ['anonymous'] });
  expect(compiled.operations).toHaveLength(stationPaths.length);
  expect(validateApiDocument(compiled.openApi)).toEqual([]);
  for (const name of stationPaths) {
    const op = compiled.openApi.paths[stationBase + '/' + name].post;
    expect(op.security).toEqual([{}]);
    expect(op['x-dayside-iam'].variants['']).toMatchObject({ access: 'protected', action: stationAction, conditionalPolicy: stationPolicies[name] });
    expect(compiled.permissions[0].operations.find(row => row.operation.endsWith('/' + name)).conditionalPolicy).toBe(stationPolicies[name]);
  }
  for (const modify of [
    row => { row.source = '__backend/src/4_api/v1/routers/proxy.mjs'; },
    row => { row.sourceOwner = '__capabilities/device-dispatch'; },
    row => { delete row.mountedBinding; },
    row => { delete row.stationIngress; },
    row => { row.mountedBinding.conditionalPolicy = 'station-bootstrap-signature'; },
    row => { row.mountedBinding.effectTarget = 'device.write'; },
    row => { row.registeredBinding.effectTarget = 'device.write'; },
    row => { row.operation = row.operation.replace('POST', 'GET'); },
  ]) {
    const changed = structuredClone(f.rows);
    modify(changed.find(row => row.operation.endsWith('/challenge')));
    expect(f.compile([f.selected], changed).issues.length).toBeGreaterThan(0);
  }
  for (const modify of [
    d => { d.operations[0].registeredDispatch.conditionalPolicy = 'learning-asset-visibility'; },
    d => { delete d.operations[0].registeredDispatch.conditionalPolicy; },
    d => { d.operations[0].http.security = [{ session: [] }]; },
    d => { d.operations[0].http.security = [{}, { device: [] }]; },
    d => { d.permissions[0].callerKinds = ['account', 'anonymous']; },
    d => { d.permissions[0].defaultRoles = ['admin']; },
    d => { d.permissions[0].scope = 'household'; },
    d => { d.permissions[0].effects = ['read']; },
    d => { d.permissions[0].resourceType = 'router'; },
  ]) {
    const changed = structuredClone(f.selected);
    modify(changed);
    expect(f.compile([changed]).issues.length).toBeGreaterThan(0);
  }
  const registrations = f.catalog.inventory();
  const observed = { ...inventory({ mounted: f.mounted, registrations }), registeredSurfaces: registrations.surfaces,
    bindings: registrations.contracts, actions: registrations.actions };
  const summary = checkApiContracts({ inventory: observed, compiled });
  expect(summary.issues.filter(issue => issue.code === 'invalid_registered_dispatch')).toEqual([]);
  for (const modify of [row => { row.source = '__backend/src/4_api/v1/routers/proxy.mjs'; },
    row => { delete row.stationIngress; }, row => { row.mountedBinding.effectTarget = 'device.write'; }]) {
    const changed = structuredClone(observed);
    modify(changed.rows.find(row => row.operation.endsWith('/challenge')));
    expect(checkApiContracts({ inventory: changed, compiled }).issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'invalid_registered_dispatch', operation: 'POST ' + stationBase + '/challenge' }),
    ]));
  }
  const descriptor = f.rows.find(row => row.operation.endsWith('/challenge')).registeredBinding;
  const broadened = new ActionCatalog([{ ...f.catalog.action(stationAction), callerKinds: ['anonymous', 'account'] }]);
  for (const surface of registrations.surfaces) broadened.registerSurface(surface);
  expect(compileContracts({ catalog: broadened, manifests: [f.selected], rows: f.rows }).issues.map(i => i.code))
    .toContain('invalid_action_constraints');
  const separate = new ActionCatalog([f.catalog.action(stationAction)]);
  for (const replacement of [
    { operation: 'POST /api/v1/device/station/other' },
    { operation: 'GET ' + stationBase + '/challenge' },
    { conditionalPolicy: stationPolicies.redeem },
    { owner: 'proxy' }, { effectTarget: 'device.write' },
  ]) expect(() => separate.registerSurface({ ...descriptor, ...replacement })).toThrow('Invalid or duplicate surface operation');
  for (const options of [{ replace: 'challenge' }, { alias: '/api/v1/device/station-alias' },
    ...['omit','substitute','wrapper','after','mismatch'].map(ingress => ({ ingress }))]) {
    const altered = await stationContractFixture({}, options);
    expect(altered.compile().issues.length).toBeGreaterThan(0);
  }
  // A separate anonymous/open action cannot obtain station bootstrap authority
  // through the registered resolver or the ordinary public-schema exception.
  const other = new ActionCatalog([{ id: 'fixture.open', scope: 'system', callerKinds: ['anonymous'], surfaces: ['browser'], proof: ['open'] }]);
  const otherBinding = { surfaceId: 'http.device', channel: 'http', operation: 'POST /api/v1/device/station/other',
    owner: 'device', action: 'fixture.open', effectTarget: 'fixture.open', kind: 'command' };
  const registered = other.registerSurface(otherBinding);
  const { operationIdFor, ...dto } = registered;
  const otherManifest = { ...f.selected, permissions: [{ ...f.selected.permissions[0], id: 'fixture.open' }],
    operations: [{ ...f.selected.operations[0], operation: otherBinding.operation, action: 'fixture.open',
      registeredDispatch: { owner: 'device', kind: 'command', effectTarget: 'fixture.open' } }] };
  const otherRows = [{ ...otherBinding, observed: true, sourceOwner: '__backend', source: '__backend/src/4_api/v1/routers/device.mjs',
    mountedBinding: dto, registeredBinding: dto, variant: '' }];
  expect(compileContracts({ catalog: other, manifests: [otherManifest], rows: otherRows }).issues.map(i => i.code))
    .toContain('invalid_action_constraints');
  const unrelatedAction = { id: 'fixture.station', scope: 'system', callerKinds: ['account'], surfaces: ['browser'], proof: ['session'] };
  const wrongCatalog = new ActionCatalog([unrelatedAction]);
  const { operationIdFor: ignored, ...wrongBinding } = wrongCatalog.registerSurface({ ...otherBinding,
    operation: 'POST ' + stationBase + '/challenge', action: unrelatedAction.id, effectTarget: unrelatedAction.id });
  const wrongManifest = { ...f.selected, permissions: [{ ...f.selected.permissions[0], ...unrelatedAction }],
    operations: [{ ...f.selected.operations[0], operation: wrongBinding.operation, action: unrelatedAction.id,
      registeredDispatch: { owner: 'device', kind: 'command', effectTarget: unrelatedAction.id },
      http: { ...f.selected.operations[0].http, security: [{ session: [] }] } }] };
  const wrongRows = [{ ...wrongBinding, sourceOwner: '__backend', source: '__backend/src/4_api/v1/routers/device.mjs',
    observed: true, stationIngress: true, mountedBinding: wrongBinding, registeredBinding: wrongBinding, variant: '' }];
  expect(compileContracts({ catalog: wrongCatalog, manifests: [wrongManifest], rows: wrongRows }).issues.map(i => i.code))
    .toContain('invalid_registered_dispatch');
  const generic = structuredClone(wrongManifest);
  delete generic.operations[0].registeredDispatch;
  generic.permissions[0].resolver = 'fixture.station';
  expect(compileContracts({ catalog: wrongCatalog, manifests: [generic], rows: wrongRows,
    resolvers: { 'fixture.station': () => ({ type: 'device', id: 'fixture' }) } }).issues.map(i => i.code))
    .toContain('invalid_registered_dispatch');
});

it('serves an update only to the station that owns it under the mounted package contract', async ({ onTestFinished }) => {
  const folder = mkdtempSync(join(tmpdir(), 'station-packages-'));
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
  const packages = createDevicePackages({ folder });
  const bytes = Buffer.from('synthetic package');
  const digest = 'a'.repeat(64);
  expect(await packages.add('desk', digest, 0, Readable.from([bytes]))).toEqual({ ok: true, size: bytes.length });
  const open = vi.spyOn(packages, 'open');
  const sessions = new Map([['desk-session', 'desk'], ['hall-session', 'hall']]);
  const registry = { verifyStation: vi.fn(async credential => {
    const id = sessions.get(credential);
    return id ? { kind: 'device', householdId: 'home', id } : null;
  }) };
  const endpoint = stationBase + '/package';
  const mount = async store => {
    const capture = await stationContractFixture(registry, { options: { packages: store } });
    const { openApi } = verifyRegisteredOwnerContract({ capture, catalog: capture.catalog, owner: '__backend',
      partial: true, owned: row => row.action === stationAction, count: stationPaths.length });
    const op = openApi.paths[endpoint].post;
    const post = selected => request((req, res) => runWithRequestContext({
      noteOperation: id => selected.push(id), notedOperation: () => selected.at(-1),
    }, () => capture.result(req, res))).post(endpoint).set({ Host: 'station.example', 'X-Forwarded-Proto': 'https' });
    if (store) {
      // Ingress refuses the Origin before dispatch. Count only selected handlers below.
      const selected = [];
      await post(selected).set('Origin', 'https://foreign.example').set('Authorization', 'Bearer desk-session')
        .send({ digest }).expect(403, 'Forbidden');
      expect(selected).toEqual([]);
      expect(registry.verifyStation).not.toHaveBeenCalled();
      expect(open).not.toHaveBeenCalled();
    }
    return async (scenario, status, { token = 'desk-session', cookie, household = 'home', body = { digest } } = {}) => {
      const selected = [];
      expect(validateApiPayload(op.requestBody.content['application/json'].schema, body, openApi)).toEqual([]);
      const call = post(selected).set('test-household', household);
      if (cookie) call.set('Cookie', '__Host-dayside_station=' + cookie);
      if (token) call.set('Authorization', 'Bearer ' + token);
      const response = await call.send(body).buffer(true).expect(status).expect('Cache-Control', 'no-store');
      expect(selected).toEqual([op.operationId]);
      expect(op.responses[status].content).toHaveProperty(response.type);
      if (status === 200) {
        expect(response.type).toBe('application/octet-stream');
        expect(response.body).toEqual(bytes);
      } else {
        expect(response.type).toBe('text/plain');
        expect(response.text).toBe(op.responses[status].content['text/plain'].examples.sample.value);
      }
      observeOutcome(op.operationId, scenario, response);
    };
  };
  const fetchPackage = await mount(packages);
  await fetchPackage('conditional', 401, { token: null, cookie: 'desk-session' });
  expect(registry.verifyStation).not.toHaveBeenCalled();
  await fetchPackage('invalid-context', 401, { household: 'other' });
  expect(registry.verifyStation).toHaveBeenCalledWith('desk-session', 'other');
  expect(open).not.toHaveBeenCalled();
  // The body cannot select another screen's package, even with the right digest.
  await fetchPackage('denied', 404, { token: 'hall-session', body: { digest, deviceId: 'desk' } });
  await fetchPackage('positive', 200);
  await fetchPackage('conditional', 200, { cookie: 'hall-session' });
  const unavailable = await mount(null);
  await unavailable('unavailable', 503);
  expect(open.mock.calls).toEqual([['hall', digest], ['desk', digest], ['desk', digest]]);
});

it('keeps secure station ingress and one-use claim and key proof authoritative after contract compilation', async ({ onTestFinished }) => {
  const root = mkdtempSync(join(tmpdir(), 'station-contract-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  let now = 1767225600000;
  let storeAvailable = true;
  const repository = new YamlServiceCredentialStore({ householdIds: () => {
    if (!storeAvailable) throw new Error('Fixture credential store unavailable');
    return ['home', 'other'];
  },
    dataService: { household: { resolvePath: (key, home) => join(root, home, key) } } });
  const registry = new ServiceCredentialRegistry({ repository, secrets: new NodeServiceCredentialSecrets(),
    runManagementAuthorized: (_, effect) => effect(), now: () => now });
  const issue = (credentialId, householdId = 'home') => registry.issue({ ctx: { householdId }, householdId,
    credentialId, id: credentialId, kind: 'device', usages: ['station'], grants: [] });
  const pair = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const otherKey = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const publicKey = pair.publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  const signature = challenge => sign('sha256', Buffer.from(challenge), pair.privateKey).toString('base64');
  const f = await stationContractFixture(registry);
  const compiled = f.compile();
  expect(compiled.issues).toEqual([]);
  expect(compiled.operations).toHaveLength(stationPaths.length);
  const { openApi } = compiled;
  const send = (name, body, { origin, host = 'station.example', secure = true, household = 'home', server = f.result } = {}) => {
    const call = request(server).post(stationBase + '/' + name).set('Host', host).set('test-household', household);
    if (secure) call.set('X-Forwarded-Proto', 'https');
    if (origin !== undefined) call.set('Origin', origin);
    return call.send(body);
  };
  const verify = (name, result, payload) => {
    const op = openApi.paths[stationBase + '/' + name].post;
    if (payload !== undefined) expect(validateApiPayload(op.requestBody.content['application/json'].schema, payload, openApi)).toEqual([]);
    const json = result.status === 200 || result.status === 503;
    expect(validateApiPayload(op.responses[result.status].content[json ? 'application/json' : 'text/plain'].schema,
      json ? result.body : result.text, openApi)).toEqual([]);
    if (result.status !== 403) expect(result.headers['cache-control']).toBe('no-store');
  };
  const claim = (await issue('fixture-station')).credential;
  const redeem = { claim, publicKey };
  const original = await repository.read('home', 'fixture-station');
  const wrongTarget = await send('redeem', redeem, { household: 'other' }).expect(401);
  verify('redeem', wrongTarget);
  for (const options of [{ secure: false }, { origin: 'https://foreign.example' }]) {
    verify('redeem', await send('redeem', redeem, options).expect(403));
  }
  verify('redeem', await send('redeem', { claim, publicKey: 'invalid' }).expect(401));
  expect(await repository.read('home', 'fixture-station')).toEqual(original);
  const replies = await Promise.all([send('redeem', redeem), send('redeem', redeem)]);
  expect(replies.map(r => r.status).sort()).toEqual([200, 401]);
  for (const response of replies) verify('redeem', response, redeem);
  const paired = await repository.read('home', 'fixture-station');
  expect(paired).toMatchObject({ version: original.version + 1, stationKey: publicKey, claimExpiresAt: null });
  await send('redeem', redeem).expect(401);
  expect(await repository.read('home', 'fixture-station')).toEqual(paired);
  const expiringClaim = (await issue('expired-station')).credential;
  now += 300000;
  await send('redeem', { claim: expiringClaim, publicKey }).expect(401);
  expect((await repository.read('home', 'expired-station')).stationKey).toBeNull();
  const challengeFor = async (id = 'fixture-station', options = { origin: 'https://station.example' }) => {
    const payload = { credentialId: id };
    const reply = await send('challenge', payload, options).expect(200);
    verify('challenge', reply, payload);
    expect(reply.body.expiresAt).toBe(now + 60000);
    return reply.body.challenge;
  };
  const missing = await send('challenge', { credentialId: 'unknown' }).expect(401);
  verify('challenge', missing);
  await send('challenge', { credentialId: 'fixture-station' }, { household: 'other' }).expect(401);
  for (const options of [{ secure: false }, { origin: 'https://foreign.example' }]) {
    verify('challenge', await send('challenge', { credentialId: 'fixture-station' }, options).expect(403));
  }
  const cross = await challengeFor('fixture-station', {});
  await send('session', { challenge: cross, signature: signature(cross) }, { household: 'other' }).expect(401);
  const body = { challenge: cross, signature: signature(cross) };
  for (const options of [{ secure: false }, { origin: 'https://foreign.example' }]) {
    verify('session', await send('session', body, options).expect(403));
  }
  const accepted = await send('session', body).expect(200);
  verify('session', accepted, body);
  expect(accepted.body.expiresAt).toBe(now + 300000);
  expect(await registry.verifyStation(accepted.body.credential, 'home')).toMatchObject({ id: 'fixture-station', version: 2 });
  expect(await registry.verifyStation(accepted.body.credential, 'other')).toBeNull();
  await send('session', body).expect(401);
  // A browser page gets the session as a cookie it cannot read.
  const browserChallenge = await challengeFor();
  const browserBody = { challenge: browserChallenge, signature: signature(browserChallenge), browser: true };
  const browserSession = await send('session', browserBody).expect(200);
  verify('session', browserSession, browserBody);
  expect(browserSession.body).toEqual({ expiresAt: now + 300000 });
  const [, cookie] = /^__Host-dayside_station=(dss1~[\w-]{44,}); Path=\/; Secure; HttpOnly; SameSite=Strict; Max-Age=300$/
    .exec(browserSession.headers['set-cookie'][0]);
  expect(await registry.verifyStation(cookie, 'home')).toMatchObject({ id: 'fixture-station' });
  // Pairing by code: asking grants nothing until an administrator approves.
  const screenKey = { publicKey: otherKey.publicKey.export({ type: 'spki', format: 'der' }).toString('base64') };
  verify('pair', await send('pair', { publicKey: 'invalid' }).expect(401));
  for (const options of [{ secure: false }, { origin: 'https://foreign.example' }]) {
    verify('pair', await send('pair', screenKey, options).expect(403));
  }
  const asked = await send('pair', screenKey).expect(200);
  verify('pair', asked, screenKey);
  expect((await send('pair', screenKey).expect(200)).body).toEqual(asked.body);
  const approve = (code, householdId = 'home') => registry.pairStation({ ctx: { householdId }, householdId, id: 'hall', grants: [], code });
  await expect(approve('ZZZZ-ZZZZ')).rejects.toMatchObject({ code: 'pairing_code_not_found' });
  await expect(approve(asked.body.code, 'other')).rejects.toMatchObject({ code: 'pairing_code_not_found' });
  await approve(asked.body.code.toLowerCase().replace(/^(.{4})/, '$1-'));
  const approved = await send('pair', screenKey).expect(200);
  verify('pair', approved);
  expect(approved.body).toEqual({ paired: { householdId: 'home', credentialId: 'screen.hall', id: 'hall', version: 1 } });
  await expect(approve(asked.body.code)).rejects.toMatchObject({ code: 'pairing_code_not_found' });
  const hall = await challengeFor('screen.hall');
  await send('session', { challenge: hall, signature: signature(hall) }).expect(401);
  const hallAgain = await challengeFor('screen.hall');
  await send('session', { challenge: hallAgain, signature: sign('sha256', Buffer.from(hallAgain), otherKey.privateKey).toString('base64') }).expect(200);
  const late = { publicKey };
  const lateCode = (await send('pair', late).expect(200)).body.code;
  now += 600000;
  await expect(approve(lateCode)).rejects.toMatchObject({ code: 'pairing_code_not_found' });
  const forged = await challengeFor();
  const wrongSignature = sign('sha256', Buffer.from(forged), otherKey.privateKey).toString('base64');
  const invalidProof = await send('session', { challenge: forged, signature: wrongSignature }).expect(401);
  verify('session', invalidProof);
  await send('session', { challenge: forged, signature: signature(forged) }).expect(401);
  const expired = await challengeFor();
  now += 60000;
  await send('session', { challenge: expired, signature: signature(expired) }).expect(401);
  expect(await repository.read('home', 'fixture-station')).toEqual(paired);
  const stale = await challengeFor();
  const rotated = await registry.rotate({ ctx: { householdId: 'home' }, householdId: 'home', credentialId: 'fixture-station', expectedVersion: 2 });
  expect(rotated.metadata.version).toBe(3);
  await send('session', { challenge: stale, signature: signature(stale) }).expect(401);
  expect(await registry.verifyStation(accepted.body.credential, 'home')).toBeNull();
  const otherClaim = (await issue('revoked-station')).credential;
  await send('redeem', { claim: otherClaim, publicKey }).expect(200);
  const revoked = await challengeFor('revoked-station');
  await registry.revoke({ ctx: { householdId: 'home' }, householdId: 'home', credentialId: 'revoked-station', expectedVersion: 2 });
  await send('challenge', { credentialId: 'revoked-station' }).expect(401);
  await send('session', { challenge: revoked, signature: signature(revoked) }).expect(401);
  expect((await repository.read('home', 'revoked-station')).revoked).toBe(true);
  const unavailableClaim = (await issue('unavailable-station')).credential;
  const stored = await repository.read('home', 'unavailable-station');
  const pendingClaim = (await issue('pending-station')).credential;
  await send('redeem', { claim: pendingClaim, publicKey }).expect(200);
  const pendingProof = await challengeFor('pending-station');
  const pendingRecord = await repository.read('home', 'pending-station');
  storeAvailable = false;
  try {
    const unavailable = await send('redeem', { claim: unavailableClaim, publicKey }).expect(503);
    verify('redeem', unavailable);
    expect(unavailable.body).toMatchObject({ ok: false, error: { type: 'InfrastructureError', code: 'store_unavailable' } });
    verify('challenge', await send('challenge', { credentialId: 'fixture-station' }).expect(503));
    verify('session', await send('session', { challenge: pendingProof, signature: signature(pendingProof) }).expect(503));
  } finally { storeAvailable = true; }
  expect(await repository.read('home', 'unavailable-station')).toEqual(stored);
  expect(await repository.read('home', 'pending-station')).toEqual(pendingRecord);
  await send('session', { challenge: pendingProof, signature: signature(pendingProof) }).expect(401);

  // With contract enforcement off, the very same native gate and registry
  // still require claim/key proof. A valid native no-Origin exchange succeeds.
  const disabled = await stationContractFixture(registry, { enforce: false });
  const oldClaim = (await issue('legacy-station')).credential;
  const legacyOptions = { server: disabled.result };
  await send('redeem', { claim: oldClaim, publicKey }, { ...legacyOptions, secure: false }).expect(403);
  await send('redeem', { claim: oldClaim, publicKey }, legacyOptions).expect(200);
  const oldChallenge = await challengeFor('legacy-station', legacyOptions);
  const oldSession = await send('session', { challenge: oldChallenge, signature: signature(oldChallenge) }, legacyOptions).expect(200);
  await send('session', { challenge: oldChallenge, signature: signature(oldChallenge) }, legacyOptions).expect(401);
  expect(await registry.verifyStation(oldSession.body.credential, 'home')).not.toBeNull();
  now += 300000;
  expect(await registry.verifyStation(oldSession.body.credential, 'home')).toBeNull();

  const preview = express().use('/api/v1', f.runtime.inheritedAdmission);
  await request(preview).post(stationBase + '/challenge').expect(403);
  for (const [name, invalid] of [['redeem', { claim: 'invalid', publicKey }], ['challenge', { credentialId: '../wrong' }],
    ['session', { challenge: 'wrong', signature: 'A'.repeat(101) }]]) {
    const schema = openApi.paths[stationBase + '/' + name].post.requestBody.content['application/json'].schema;
    expect(validateApiPayload(schema, invalid, openApi)).not.toEqual([]);
    verify(name, await send(name, invalid).expect(401));
  }
});

import { DeviceReportService } from '#apps/devices/services/DeviceReportService.mjs';
import { HardwareNames } from '#apps/devices/services/HardwareNames.mjs';
import { sharedScreenGrants } from '#apps/auth/sharedScreen.mjs';

it('limits station hardware to the current paired Fitness host in mounted contract dispatch', async () => {
  const reports = new DeviceReportService({ scheduler: { after: () => () => {} } });
  const registry = { verifyStation: async id => ['gym', 'side', 'other', 'denied'].includes(id)
    ? { kind: 'device', householdId: 'home', id, grants: id === 'denied' ? [] : sharedScreenGrants(id, [{ id: 'fitness', act: true }]) } : null };
  let hosts = null;
  const names = new HardwareNames({ reports, store: { read: () => hosts, update: (_home, change) => { hosts = change(hosts ?? {}); } } });
  const options = createStationOptions({ reports, names, screens: { deviceOf: id => id === 'side' ? 'gym' : id } });
  const f = await stationContractFixture(registry, { options });
  const compiled = f.compile();
  expect(compiled.issues).toEqual([]);
  expect(compiled.operations).toHaveLength(stationPaths.length + 8);
  expect(validateApiDocument(compiled.openApi)).toEqual([]);
  const send = (method, path, id = 'gym') => request(f.result)[method](stationBase + '/hardware' + path)
    .set({ 'X-Forwarded-Proto': 'https', Host: 'station.example', Origin: 'https://station.example', Cookie: '__Host-dayside_station=' + id });
  const revision = 'boot7.32';
  const hardware = { schema: 'hardware.v1', revision, ageMs: 40, roles: [{ id: 'ant', kind: 'ant-receiver', expected: 1, usable: 0, state: 'unavailable' }],
    slots: [{ id: 'ant-b', role: 'ant', label: 'Receiver B', key: 'usb:0fcf:1009:0a1b2c3d4e5f', serial: 'private', presence: 'present', binding: 'closed', function: 'unknown', actions: ['check', 'recover'] }] };
  const report = { protocol: 'device-report.v1', build: { id: 'fixture' }, commands: ['hardware-check', 'hardware-recover'], hardware };
  expect(reports.receive('gym', { report, householdId: 'home' }).ok).toBe(true);
  const snapshot = await send('get', '', 'side').expect(200);
  const schema = compiled.openApi.paths[stationBase + '/hardware'].get.responses['200'].content['application/json'].schema;
  expect(validateApiPayload(schema, snapshot.body, compiled.openApi)).toEqual([]);
  expect(snapshot.body.slots[0].actions).toEqual(['check']);
  expect(snapshot.text).not.toContain('private');
  await send('get', '').set('If-None-Match', snapshot.headers.etag).expect(304);
  // A rename needs no new report: the next read has it, under a new tag.
  names.rename('home', { host: 'gym', key: 'usb:0fcf:1009:0a1b2c3d4e5f', name: 'North receiver' });
  const renamed = await send('get', '').set('If-None-Match', snapshot.headers.etag).expect(200);
  expect([snapshot, renamed].map(({ body }) => body.slots[0].label)).toEqual(['Receiver B', 'North receiver']);
  expect(renamed.headers.etag).not.toBe(snapshot.headers.etag);
  expect(validateApiPayload(schema, renamed.body, compiled.openApi)).toEqual([]);
  await send('get', '', 'other').expect(503);
  await send('get', '?deviceId=gym', 'other').expect(400);
  await send('get', '', 'denied').expect(403);
  await send('get', '').set('Origin', 'https://other.example').expect(403);
  await send('get', '/history?slot=ant-b&minutes=1441').expect(400);
  expect((await send('get', '/history?slot=ant-b&minutes=2').expect(200)).body.history).toHaveLength(2);
  await send('post', '/recover').send({ revision, slot: 'ant-b', idempotencyKey: 'k' }).expect(403);
  await send('post', '/check').send({ revision, command: 'restart' }).expect(400);
  await send('post', '/check').send({ revision: 'boot7.31' }).expect(409);
  await send('post', '/check').send({ revision, slot: 'alien' }).expect(404);
  expect(await reports.collect('gym', 0)).toEqual([]);
  const { body: { id } } = await send('post', '/check').send({ revision }).expect(202);
  const path = '/operations/' + id;
  await send('get', path, 'side').expect(404);
  expect((await send('post', '/check', 'side').send({ revision }).expect(202)).body.id).toBe(id);
  const commands = await reports.collect('gym', 0);
  expect(commands).toMatchObject([{ action: 'hardware-check', params: { revision } }]);
  const next = 'boot7.33';
  reports.receive('gym', { report: { ...report, hardware: { ...hardware, revision: next } }, householdId: 'home',
    results: [{ id: commands[0].id, ok: true, result: { state: 'verified', revision: next } }] });
  await send('get', path).expect(200, { id, state: 'verified', revision: next });
  await send('post', '/check').send({ revision: next }).expect(429);
  for (const [method, suffix] of [['get', ''], ['get', '/history'], ['get', path], ['post', '/check'], ['post', '/recover']]) {
    await send(method, suffix, 'revoked').expect(401);
    if (method === 'get') await send('head', suffix, 'revoked').expect(401);
  }
});

it('says that live TV is not set up at the root of its mount', async () => {
  const app = express().use('/api/v1/proxy', createProxyRouter({ logger: {}, passthroughHandlers: {}, proxyMediaService: {} }));
  for (const method of ['get', 'head']) {
    observeOutcome('proxy.plex-live.base.' + method, 'unavailable', await request(app)[method]('/api/v1/proxy/plex-live').expect(503));
  }
});

it('turns one named screen of a device on and off, and loads on it, only for who may control that device', async () => {
  const effects = [];
  const house = { big: 'off' };
  const device = { getState: async () => ({ power: { displays: house } }),
    powerOn: async display => { effects.push('on ' + display); house.big = 'on'; return { ok: true }; },
    powerOff: async display => { effects.push('off ' + display); house.big = 'off'; return { ok: true }; } };
  const devices = { get: id => (id === 'screen-a' ? device : null) };
  const callControl = { hasActive: () => false };
  const fleetService = new DeviceFleetControlService({ devices, logger: {}, callControl, configuration: {} });
  const screens = [{ id: 'wall', name: 'Wall', page: 'screen-a', display: 'big' }, { id: 'desk', name: 'Desk', page: 'screen-b', display: null }];
  const switches = new ScreenSwitches({ clock: Date, deviceOf: devices.get, screensOf: () => screens,
    recordOf: id => (id === 'screen-a' ? { name: 'Den', device_control: { displays: { big: { on_script: 'a', off_script: 'b' } } } } : null) });
  const activityService = new DeviceActivityService({ switchesFor: id => switches.list(id), logger: {} });
  const wakeAndLoad = { execute: async (_id, query, { screen, adoptSnapshot }) => {
    if (screen !== undefined && !screens.some(({ id }) => id === screen)) return { ok: false, failedStep: 'load', code: 'SCREEN_UNKNOWN', error: 'This device has no such screen' };
    effects.push(`load ${adoptSnapshot ? 'session' : JSON.stringify(query)} ${screen}`);
    return { ok: true, screen: { id: screen, name: 'Wall' } };
  } };
  const dispatchService = new DeviceContentDispatchService({ wakeAndLoad, logger: {}, configuration: { device: () => null },
    idempotency: new DispatchIdempotencyService({ clock: Date, logger: {} }) });
  const ways = ['on', 'off', 'toggle', 'load', 'activities'];
  const f = await deviceFixture({
    select: ({ operation }) => ways.some(way => operation.endsWith(' /api/v1/device/:deviceId/' + way)) && operation !== 'POST /api/v1/device/:deviceId/activities',
    beforeGate: app => app.use((req, _res, next) => { req.activityRollout = { canRead: () => true, canPublish: () => true }; next(); }),
    mount: app => app.use('/api/v1/device', createDeviceRouter({ fleetService, dispatchService, activityService, logger: {},
      switchService: new ScreenSwitchControlService({ switches, fleet: fleetService, screenControl: null, logger: {} }) })),
  });
  expect(f.rows).toHaveLength(11);
  const snapshot = { sessionId: 'fixture-session', state: 'playing', currentItem: { contentId: 'plex:1', format: 'video', title: 'Fixture' }, position: 1,
    queue: { items: [], currentIndex: -1, upNextCount: 0 }, config: { shuffle: false, repeat: 'off', shader: null, volume: 50 },
    meta: { ownerId: 'screen-a', updatedAt: '2026-01-01T00:00:00Z' } };
  const path = '/api/v1/device/screen-a/';
  const calls = ways.flatMap(way => ['GET', 'HEAD'].map(method => [method, way,
    way === 'activities' ? '?version=1' : way === 'load' ? '?play=plex:1&screen=wall' : '?screen=wall']));
  const session = id => ({ mode: 'adopt', snapshot, dispatchId: id, screen: 'wall' });
  const all = [...calls, ['POST', 'load', '', session]];
  const ask = ([method, way, query, body], name, options) => f.send(method, path + way + query, body?.(name), options);
  const id = ([method, way]) => `device.deviceId.${way}.${method.toLowerCase()}`;
  // Another device's grant is no grant for this one.
  for (const [action, type] of [['device.control.write', 'device'], ['device.control.write', 'device-media'], ['device.read', 'device']]) f.grant(action, type, 'screen-b');
  for (const call of all) observeOutcome(id(call), 'denied', await ask(call, 'denied').expect(403));
  for (const [action, type] of [['device.control.write', 'device'], ['device.control.write', 'device-media'], ['device.read', 'device']]) f.grant(action, type, 'screen-a');
  for (const call of all) {
    await ask(call, 'nobody', { proof: false }).expect(403);
    observeOutcome(id(call), 'invalid-context', await ask(call, 'away').set('test-home', 'other').expect(403));
  }
  expect(effects).toEqual([]);
  const expected = { on: () => ['on big'], off: () => ['off big'], toggle: () => [house.big === 'on' ? 'off big' : 'on big'],
    load: () => ['load {"play":"plex:1"} wall'], activities: () => [] };
  for (const call of all) {
    const [method, way] = call;
    const effect = method === 'POST' ? ['load session wall'] : expected[way]();
    const answer = observeOutcome(id(call), 'positive', await ask(call, 'positive').expect(200));
    expect(effects.splice(0), `${method} ${way}`).toEqual(effect);
    if (method === 'HEAD') expect(answer.text).toBeUndefined();
    else f.validate(method, '/api/v1/device/:deviceId/' + way, answer);
  }
  const { body } = await f.send('GET', path + 'activities?version=1').expect(200);
  expect(body.status.switches).toEqual([{ id: 'wall', name: 'Wall', state: house.big }]);
  for (const way of ['on', 'off', 'toggle', 'load']) {
    const query = `${way}?${way === 'load' ? 'play=plex:1&' : ''}screen=roof`;
    f.validate('GET', '/api/v1/device/:deviceId/' + way, await f.send('GET', path + query).expect(400));
    await f.send('HEAD', path + query).expect(400);
  }
  house.big = 'unavailable';
  f.validate('GET', '/api/v1/device/:deviceId/toggle', await f.send('GET', path + 'toggle?screen=wall').expect(409));
  expect(effects).toEqual([]);
});
