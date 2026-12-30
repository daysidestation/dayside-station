import { it, expect } from 'vitest';
import { captureProvenance, inventoryRevision } from './preflight/provenance.mjs';
import express from 'express';
import { captureUnscoped } from './preflight/unscoped.mjs';
import { METHODS } from 'node:http';
import { markHttpMiddleware } from '#system/http/terminalHttpMount.mjs';
import { createRequire } from 'node:module';
import { stationIngress, roomAccess } from '#api/middleware/screenIdentityResolver.mjs';
import { createProxyRouter } from '#api/v1/routers/proxy.mjs';
import { createDevProxy } from '#api/v1/middleware/createDevProxy.mjs';
import { checkSurfaceCoverage } from '#composition/access/surfaceCatalog.mjs';
import { InMemoryRequestDeduplicationStore } from '#adapters/http/InMemoryRequestDeduplicationStore.mjs';
import { createHomebotRouter } from '../../__app_modules/household/homebot/server/api/homebot.mjs';
import { createNutribotRouter } from '../../__app_modules/wellness/nutribot/server/api/routers/nutribot.mjs';
import { createFitnessRouter } from '../../__app_modules/wellness/fitness/server/api/fitness.mjs';
import { FitnessWebhookService } from '../../__app_modules/wellness/fitness/server/application/services/FitnessWebhookService.mjs';
import { StravaWebhookAdapter } from '../../__app_modules/wellness/fitness/server/adapters/strava/StravaWebhookAdapter.mjs';
import { createJournalistRouter } from '../../__app_modules/personal/journalist/server/api/journalist.mjs';
import { ActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';
import { registerHttpSelectors } from '#system/http/inspectableRouterMount.mjs';
import { createDeviceRouter } from '#api/v1/routers/device.mjs';
import request from 'supertest';
import { inventory, inventoryOwnerIndex } from './api-inventory.mjs';
import { checkDeviceReview, distinctCounts, joinAssemblies, withAssemblies } from './preflight/assemblies.mjs';
import { readContractManifests } from '#composition/access/accessModelSources.mjs';
import { scaffoldApiContract } from './scaffold-api-contract.mjs';
import { checkApiContracts } from './check-api-contracts.mjs';
import * as sharedScreenPolicy from '#apps/auth/sharedScreen.mjs';

function deviceBoots() {
  const [manifest] = readContractManifests(['__capabilities/device-dispatch']);
  const declarations = manifest.operations.filter(row => row.channel === 'http');
  const routes = new Map();
  for (const { surfaceId, operation, variant } of declarations) {
    if (!routes.has(operation)) routes.set(operation, { surfaceId, channel: 'http', operation });
    if (variant) (routes.get(operation).variants ??= []).push(variant);
  }
  const boot = rows => ({
    mounted: structuredClone([...routes.values()]),
    registrations: { contracts: rows.map(row => ({ ...structuredClone(row), owner: manifest.owner })) },
  });
  const meetings = declarations.filter(row => row.action?.startsWith('device.meetings.'));
  return { manifest, disabled: boot([]), starter: boot(meetings), reviewed: boot(declarations) };
}

it('checks the device registrations and mounted selectors in each boot before combining the captures', () => {
  const boots = deviceBoots();
  expect(checkDeviceReview(boots, boots.manifest)).toEqual({
    disabled: 0,
    starter: boots.starter.registrations.contracts.length,
    reviewed: boots.reviewed.registrations.contracts.length,
  });
});

it.each([
  ['registration while disabled', b => b.disabled.registrations.contracts.push(b.starter.registrations.contracts[0])],
  ['missing Zoom HEAD', b => { b.starter.registrations.contracts = b.starter.registrations.contracts.filter(r => !r.operation.startsWith('HEAD ')); }],
  ['premature NFC registration', b => b.starter.registrations.contracts.push(b.reviewed.registrations.contracts.find(r => r.variant))],
  ['missing reviewed binding', b => b.reviewed.registrations.contracts.pop()],
  ['duplicate reviewed binding', b => b.reviewed.registrations.contracts.push(b.reviewed.registrations.contracts[0])],
  ['missing route', b => b.reviewed.mounted.pop()],
  ['undeclared device mount', b => b.reviewed.mounted.push({ ...b.reviewed.mounted[0],
    sourceOwner: b.manifest.owner, operation: 'GET /api/v1/device/undeclared' })],
  ['missing selector', b => b.starter.mounted.find(r => r.variants).variants.pop()],
  ['duplicate selector', b => b.reviewed.mounted.find(r => r.variants).variants.push('map')],
  ['wrong selector', b => { b.reviewed.registrations.contracts.find(r => r.selector).selector.name = 'wrong'; }],
  ...['surfaceId', 'operationId', 'owner', 'access', 'action', 'variant'].map(field =>
    ['wrong ' + field, b => { b.reviewed.registrations.contracts[0][field] = 'wrong'; }]),
])('rejects a device review capture with %s', (_description, change) => {
  const boots = deviceBoots();
  change(boots);
  expect(() => checkDeviceReview(boots, boots.manifest)).toThrow(/device contract/i);
});

it('says which server mounts an operation, so a one-household route is not taken for a configured one (IF11.2)', async () => {
  const row = (operation, variant = '') => ({ channel: 'http', operation, variant, surfaceId: 'http.x', source: 'x.mjs', owner: '__backend' });
  const report = (...mounted) => ({ mounted, opaque: [], registrations: { actions: [], surfaces: [], contracts: [] } });
  const single = await captureUnscoped();
  const joined = joinAssemblies({ disabled: report(row('GET /a')), starter: report(row('GET /a')), reviewed: report(row('GET /a'), row('POST /b', 'read')),
    configured: report(row('GET /a'), row('POST /b', 'read'), row('POST /b', 'map')), single });
  const rows = withAssemblies(joined.mounted, joined.assemblies);
  const of = (operation, variant = '') => rows.find(entry => entry.operation === operation && (entry.variant ?? '') === variant).assemblies;
  expect(of('GET /a')).toEqual(['disabled', 'starter', 'reviewed', 'configured']);
  expect(of('POST /b', 'map')).toEqual(['configured']);
  expect(single.mounted.length).toBeGreaterThan(0);
  expect(of(single.mounted[0].operation, single.mounted[0].variant ?? '')).toEqual(['single']);
  const fixture = withAssemblies([row('GET /a'), row('POST /b', 'read'), row('POST /b', 'map')], joined.assemblies);
  expect(distinctCounts(fixture)).toEqual({ operations: 2, variants: 3, owners: 1, mounts: 3, onlySingleHousehold: 0 });
  expect(distinctCounts(rows).onlySingleHousehold).toBe(joined.assemblies.single.length);
  expect(() => joinAssemblies({ disabled: report(), starter: report(), reviewed: report(row('GET /lost')), configured: report(), single: report() }))
    .toThrow('removed operations');
});

it('preserves aliases and flags unowned commands', async () => {
  const catalog = new ActionCatalog();
  const capture = await captureExpressAssembly({ Router: express.Router, catalog, assemble() {
    const child = express.Router();
    child.get('/tags', (_req, res) => res.end());
    const handlers = { map: (_req, res) => res.end(), remove: (_req, res) => res.end() };
    child.post('/dispatch', express.json(), (req, res) => handlers[req.body.op](req, res));
    registerHttpSelectors(child, '/dispatch', 'POST', handlers);
    return express.Router().use('/a', child).use('/b', child)
      .use('/opaque', (_req, res) => res.end());
  } });
  const { rows, issues } = inventory(capture);
  expect(rows.map(r => r.operation)).toEqual(expect.arrayContaining(['GET /a/tags','GET /b/tags']));
  expect(issues.map(i => i.code)).toEqual(expect.arrayContaining(['unmapped','opaque']));
  expect(rows.filter(r => r.operation === 'POST /a/dispatch').map(r => r.variant).sort())
    .toEqual(['map', 'remove']);
  expect(rows.find(r => r.operation === 'GET /a/tags').source).toBe('scripts/access/api-inventory.test.mjs');
});

it('joins by variant, retains stale registrations and reports duplicate and missing owners', () => {
  const base = { surfaceId: 'probe', channel: 'http', operation: 'POST /items', source: 'probe.mjs' };
  const mount = { ...base, variant: 'map' };
  const { rows, issues } = inventory({ mounted: [mount, mount, { ...base, variant: 'remove' }], opaque: [], registrations: { surfaces: [
    { ...base, variant: 'map', owner: 'probe', action: 'item.map' },
    { ...base, variant: 'old', owner: 'probe', action: 'item.old' },
  ] } });
  expect(rows.map(({ variant, action, observed }) => [variant, action, observed])).toEqual([['map', 'item.map', true], ['old', 'item.old', false], ['remove', null, true]]);
  expect(issues.map(i => i.code)).toEqual(expect.arrayContaining(['duplicate', 'missing-owner', 'unmapped', 'unmounted']));
  expect(() => inventory({ mounted: [], registrations: { surfaces: [] } })).toThrow(/empty/i);
});

it('keeps the mounted path distinct from a legacy unprefixed registration', async () => {
  const catalog = new ActionCatalog([{ id: 'probe.write', scope: 'household', callerKinds: ['account'], surfaces: ['browser'], proof: ['session'] }]);
  catalog.registerSurface({ surfaceId: 'probe', channel: 'http', operation: 'POST /tags', action: 'probe.write', owner: 'probe', kind: 'command', effectTarget: 'tag' });
  const capture = await captureExpressAssembly({ Router: express.Router, catalog, assemble() {
    const child = express.Router().post('/tags', (_req, res) => res.end());
    return express.Router().use('/api/v1', child).use('/other', child);
  } });
  const { rows, issues } = inventory({ ...capture, sourceAudit: { added: [{ route: 'POST /missing', count: 1 }] } });
  expect(rows.map(row => [row.operation, row.action])).toEqual([
    ['POST /api/v1/tags', null], ['POST /other/tags', null], ['POST /tags', 'probe.write'],
  ]);
  expect(issues).toEqual(expect.arrayContaining([
    expect.objectContaining({ code: 'unmounted', operation: 'POST /tags' }),
    expect.objectContaining({ code: 'source-unmounted', operation: 'POST /missing' }),
  ]));
});

it('captures actual NFC handler selectors and joins distinct registrations for one URL', async () => {
  const operation = 'POST /api/v1/device/:deviceId/nfc/admin';
  const base = { surfaceId: 'device', channel: 'http', operation, owner: '__capabilities/device-dispatch', kind: 'command' };
  // The contract compiler supplies variant registrations in addition to the
  // runtime ActionCatalog parent registration.
  const catalog = { inventory: () => ({ actions: [], projections: [], surfaces: [
    { ...base, action: 'nfc.parent' },
    { ...base, variant: 'map', action: 'nfc.map' },
    { ...base, variant: 'read', action: 'nfc.read' },
    { ...base, variant: 'remove', action: 'nfc.remove' },
    { ...base, variant: 'retired', action: 'nfc.retired' },
  ] }) };
  const commands = [];
  const capture = await captureExpressAssembly({ Router: express.Router, catalog, assemble() {
    return express().use(express.json()).use('/api/v1/device', createDeviceRouter({
      phoneInbox: { serves: () => true, authorize: () => ({ ok: true }) },
      phoneNfcAdmin: { handle: async input => { commands.push(input.op); return { status: input.op }; } },
    }));
  } });
  const { rows, issues } = inventory(capture);
  expect(rows.filter(row => row.operation === operation).map(row => [row.variant, row.action])).toEqual([
    ['', 'nfc.parent'], ['map', 'nfc.map'], ['read','nfc.read'], ['remove', 'nfc.remove'], ['retired', 'nfc.retired'],
  ]);
  expect(issues.filter(issue => issue.operation === operation)).toEqual([
    expect.objectContaining({ code: 'unmounted' }),
  ]);
  expect(capture.opaque).not.toContainEqual(expect.objectContaining({ parentPath: '/api/v1/device/:deviceId/nfc/admin', reason: 'ambiguous_registration' }));
  for (const op of ['map','read', 'remove']) await request(capture.result).post('/api/v1/device/phone/nfc/admin').send({ op }).expect(200);
  for (const op of ['retired', 'constructor', '__proto__']) await request(capture.result).post('/api/v1/device/phone/nfc/admin').send({ op }).expect(400);
  expect(commands).toEqual(['map','read', 'remove']);
});

it('reports unresolved source audit counts even when a mounted suffix matches and retains USE deltas', () => {
  const result = inventory({ mounted: [{ channel: 'http', surfaceId: 'probe', operation: 'GET /a/items' }], registrations: { surfaces: [] }, sourceAudit: {
    added: [{ route: 'GET /items', count: 2 }, { route: 'USE /nested', count: 1 }],
  } });
  expect(result.issues).toEqual(expect.arrayContaining([
    expect.objectContaining({ code: 'source-unverified', operation: 'GET /items', count: 2 }),
    expect.objectContaining({ code: 'source-unverified', operation: 'USE /nested', count: 1 }),
  ]));
});

it.each(['', 'map'])('reports a live dispatcher registered as unavailable (variant %j)', async unavailableVariant => {
  const operation = 'POST /api/v1/device/:deviceId/nfc/admin';
  const path = operation.slice('POST '.length);
  const base = { surfaceId: 'device', channel: 'http', operation, owner: '__capabilities/device-dispatch' };
  const catalog = { inventory: () => ({ actions: [], projections: [], surfaces: ['', 'map', 'remove'].map(variant => ({
    ...base, variant, kind: variant === unavailableVariant ? 'unavailable' : 'command',
    action: variant === unavailableVariant ? null : 'nfc.change',
  })) }) };
  const capture = await captureExpressAssembly({ Router: express.Router, catalog, assemble() {
    return express.Router().use('/api/v1/device', createDeviceRouter({
      phoneInbox: { serves: () => true, authorize: () => ({ ok: true }) },
      phoneNfcAdmin: { handle: async input => ({ status: input.op }) },
    }));
  } });
  expect(capture.opaque).toContainEqual({ channel: 'http', parentPath: path, reason: 'unavailable_handler_unverified' });
  expect(capture.mounted.find(row => row.operation === operation && row.variant === unavailableVariant)).not.toHaveProperty('unavailable', true);
  expect(inventory(capture).issues).toContainEqual(expect.objectContaining({ code: 'opaque', operation: path }));
});

it('keeps a reviewed station ingress guard in dispatch and reports an unreviewed lookalike', async () => {
  const catalog = new ActionCatalog();
  const capture = await captureExpressAssembly({ Router: express.Router, catalog, assemble() {
    return express().use('/station', stationIngress('https://station.example'), express.Router().post('/challenge', (_req, res) => res.end()))
      .use('/unknown', (_req, res, next) => next())
      .use('/errors', (_err, _req, res, _next) => res.sendStatus(503));
  } });
  expect(capture.opaque).toEqual([expect.objectContaining({ parentPath: '/unknown', reason: 'opaque_middleware' })]);
  expect(capture.mounted.map(row => row.operation)).toEqual(['POST /station/challenge']);
  await request(capture.result).post('/station/challenge').expect(403);
});

it('enumerates the actual proxy prefix methods while preserving preceding routes and URL rewrites', async () => {
  const catalog = new ActionCatalog();
  const backendRouter = createRequire(new URL('../../__backend/package.json', import.meta.url))('express').Router;
  const capture = await captureExpressAssembly({ Router: backendRouter, catalog, assemble() {
    const proxy = createProxyRouter({ passthroughHandlers: {
      plex: (req, res) => res.json({ method: req.method, url: req.url }),
      komga: (req, res) => res.json({ url: req.url }),
    }, compositeHeroService: { get: async () => ({ kind: 'invalid' }) } });
    return express().use('/proxy', proxy).use('/alias', proxy);
  } });
  expect(capture.opaque).toEqual([]);
  const prefixes = capture.mounted.filter(row => row.unboundTerminal);
  expect(prefixes.map(row => row.operation).sort()).toEqual(['proxy', 'alias'].flatMap(mount =>
    ['plex', 'plex-live', 'plex-live-art', 'immich', 'reddit', 'komga', 'abs'].flatMap(path =>
      METHODS.filter(method => method !== 'CONNECT').map(method => `${method} /${mount}/${path}{/*splat}`))).sort());
  expect(prefixes.every(row => row.surfaceId === 'unattributed-http')).toBe(true);
  const coverage = checkSurfaceCoverage({ catalog, ...capture });
  expect(coverage.ok).toBe(false);
  expect(coverage.unboundTerminal).toEqual(prefixes);
  await request(capture.result).get('/proxy/plex/image?w=20&h=30').expect(200, {
    method: 'GET', url: '/photo/:/transcode?width=20&height=30&upscale=1&url=%2Fimage',
  });
  await request(capture.result).put('/alias/plex').expect(200, { method: 'PUT', url: '/' });
  await request(capture.result).trace('/proxy/plex/target').expect(200, { method: 'TRACE', url: '/target' });
  await request(capture.result).get('/proxy/komga/composite/book/1').expect(400);
  await request(capture.result).delete('/proxy/abs').expect(503);
});

it('captures conditional dev forwarding even while disabled and preserves the real dispatch', async () => {
  const catalog = new ActionCatalog();
  const capture = await captureExpressAssembly({ Router: express.Router, catalog, assemble() {
    const proxy = createDevProxy({ forwarder: {
      getTargetHost: () => 'test.example',
      forward: async ({ method, originalUrl }) => ({ status: 202, json: true, body: { method, originalUrl } }),
    } });
    return express().use('/dev', proxy.router).use('/webhook', proxy.middleware)
      .post('/webhook', (_req, res) => res.json({ local: true }));
  } });
  expect(capture.opaque).toEqual([]);
  expect(capture.mounted.filter(row => row.unboundTerminal).map(row => row.operation).sort())
    .toEqual(METHODS.filter(method => method !== 'CONNECT').map(method => `${method} /webhook{/*splat}`).sort());
  await request(capture.result).post('/webhook').expect(200, { local: true });
  await request(capture.result).post('/dev/proxy_toggle').expect(200);
  await request(capture.result).delete('/webhook/child').expect(202, { method: 'DELETE', originalUrl: '/webhook/child' });
});

it('leaves scoped webhook forwarding unmounted and preserves the actual provider checks', async () => {
  const catalog = new ActionCatalog();
  const forwarded = [];
  const delivered = [];
  const bots = ['nutribot', 'journalist', 'homebot'];
  const paths = [...bots.map(bot => `/api/v1/${bot}/webhook`), '/api/v1/fitness/provider/webhook'];
  const proxy = createDevProxy({ allowForwarding: false, forwarder: {
    getTargetHost: () => 'test.example',
    forward: async input => { forwarded.push(input); return { status: 202 }; },
  } });
  const logger = { info() {}, warn() {}, error() {}, debug() {} };
  const adapter = new StravaWebhookAdapter({ verifyToken: 'challenge-secret', logger });
  const fitnessWebhookService = new FitnessWebhookService({ householdId: 'home', providerWebhookAdapters: { strava: adapter }, logger });
  const capture = await captureExpressAssembly({ Router: express.Router, catalog, assemble() {
    const app = express().use(express.json());
    app.use('/api/v1/dev', proxy.router);
    if (proxy.middleware) app.use(paths, proxy.middleware);
    const routerOptions = bot => ({ logger, secretToken: `${bot}-secret`,
      idempotencyStore: new InMemoryRequestDeduplicationStore(),
      webhookHandler: (req, res) => { delivered.push([bot, req.body.update_id]); res.sendStatus(200); },
    });
    app.use('/api/v1/nutribot', createNutribotRouter({}, routerOptions('nutribot')));
    app.use('/api/v1/journalist', createJournalistRouter({}, routerOptions('journalist')));
    app.use('/api/v1/homebot', createHomebotRouter(routerOptions('homebot')));
    app.use('/api/v1/fitness', createFitnessRouter({ fitnessWebhookService, logger }));
    return app;
  } });
  expect(capture.mounted.filter(row => row.unboundTerminal)).toEqual([]);
  expect(capture.mounted.filter(row => paths.includes(row.operation.split(' ')[1])).map(row => row.operation).sort())
    .toEqual([...paths.map(path => `POST ${path}`), `GET ${paths.at(-1)}`, `HEAD ${paths.at(-1)}`].sort());
  const client = request(capture.result);
  await client.post('/api/v1/dev/proxy_toggle').expect(403);
  await client.post('/api/v1/dev/proxy_toggle').expect(403);
  await client.get('/api/v1/dev/proxy_status').expect(200, { proxyEnabled: false, targetHost: 'test.example', configured: true });
  for (const bot of bots) {
    const path = `/api/v1/${bot}/webhook`;
    const post = token => client.post(path).set('x-telegram-bot-api-secret-token', token)
      .send({ update_id: 7, message: { chat: { id: 4 }, message_id: 1, text: 'fixture' } });
    await post('wrong').expect(200, { ok: true });
    expect(delivered.some(([name]) => name === bot)).toBe(false);
    await post(`${bot}-secret`).expect(200);
    await post(`${bot}-secret`).expect(200, { ok: true, skipped: true, reason: 'duplicate' });
    await client.delete(`${path}/child`).expect(404);
  }
  const path = paths.at(-1);
  const query = { 'hub.mode': 'subscribe', 'hub.challenge': 'echo' };
  await client.get(path).query(query).expect(403);
  await client.get(path).query({ ...query, 'hub.verify_token': 'challenge-secret' }).expect(200, { 'hub.challenge': 'echo' });
  expect(delivered).toEqual(bots.map(bot => [bot, 7]));
  expect(forwarded).toEqual([]);
  expect(proxy.getState().proxyEnabled).toBe(false);
});

it('captures room seat mutations and preserves the station refusal and allowed effect', async () => {
  const catalog = new ActionCatalog();
  const effects = [];
  const station = { kind: 'device', id: 'station', householdId: 'home', grants: [
    { action: 'room.view', scope: 'resource', resource: { type: 'app', id: 'piano' } },
    { action: 'activity.record', scope: 'resource', resource: { type: 'app', id: 'piano' } },
  ] };
  const capture = await captureExpressAssembly({ Router: express.Router, catalog, assemble() {
    const app = express().set('trust proxy', true).use(express.json());
    app.use((req, _res, next) => { req.householdId = 'home'; next(); });
    const middleware = roomAccess({ sharedScreen: sharedScreenPolicy,
      activitySeats: { issueRoomSeat: (input, body) => { effects.push({ input, body }); return 'seat'; } },
      registry: { verifyStation: async token => token === 'valid' ? station : null },
      stationOrigin: 'https://station.example', scopedAuth: { catalog, routes: { enabledFor: () => true } },
      installationHousehold: 'home',
    });
    return app.use('/api/v1', middleware).use('/alias', middleware);
  } });
  expect(capture.opaque).toEqual([]);
  const bound = capture.mounted.filter(row => !row.unboundTerminal);
  const unbound = capture.mounted.filter(row => row.unboundTerminal);
  expect(bound.map(row => row.operation).sort()).toEqual(['fitness', 'piano', 'school'].map(app => `POST /api/v1/${app}/activity/seat`));
  expect(unbound.map(row => row.operation).sort()).toEqual(['fitness', 'piano', 'school'].map(app => `POST /alias/${app}/activity/seat`));
  expect(checkSurfaceCoverage({ catalog, ...capture, mounted: bound }).ok).toBe(true);
  expect(inventory({ ...capture, mounted: bound }).issues).toEqual([]);
  expect(catalog.action('activity.record')).toMatchObject({
    scope: 'household', callerKinds: ['device'], proof: ['device'], surfaces: ['kiosk', 'room'],
  });
  for (const row of bound) {
    expect(catalog.surface(row)).toMatchObject({
      owner: 'household-identity', kind: 'command', action: 'activity.record', effectTarget: 'activity.seat',
    });
  }
  const post = path => request(capture.result).post(path).set('Host', 'station.example')
    .set('X-Forwarded-Proto', 'https').set('Origin', 'https://station.example').send({ test: true });
  await post('/api/v1/piano/activity/seat').expect(401);
  const cookie = '__Host-dayside_station=valid';
  await post('/api/v1/school/activity/seat').set('Cookie', cookie).expect(403);
  await post('/api/v1/piano/activity/seat').set('Cookie', cookie).unset('Origin').expect(403);
  await post('/api/v1/piano/activity/seat').set('Cookie', cookie).set('Origin', 'https://other.example').expect(403);
  await post('/api/v1/piano/activity/seat').set('Cookie', cookie + '; ' + cookie).expect(401);
  await post('/api/v1/piano/activity/seat').set('Cookie', cookie).set('X-Forwarded-Proto', 'http').expect(401);
  await post('/api/v1/piano/activity/seat/').set('Cookie', cookie).expect(403);
  await post('/api/v1/unknown/activity/seat').set('Cookie', cookie).expect(403);
  await post('/alias/piano/activity/seat').set('Cookie', cookie).expect(403);
  const grants = station.grants;
  for (const action of ['room.view', 'activity.record']) {
    station.grants = grants.filter(grant => grant.action !== action);
    await post('/api/v1/piano/activity/seat').set('Cookie', cookie).expect(403);
  }
  station.grants = grants;
  expect(effects).toEqual([]);
  await post('/api/v1/piano/activity/seat').set('Cookie', '__Host-dayside_station=valid').expect(200, { seatId: 'seat' });
  expect(effects).toEqual([{ input: { hostId: 'home', stationId: 'station', activityId: 'piano' }, body: { test: true } }]);
});

it('keeps an undispatched terminal unbound even if a catalog operation has the same path', async () => {
  const catalog = new ActionCatalog([{ id: 'activity.record', scope: 'household',
    callerKinds: ['device'], proof: ['device'], surfaces: ['kiosk', 'room'] }]);
  catalog.registerSurface({ surfaceId: 'http.household-identity', channel: 'http', operation: 'POST /api/v1/piano/activity/seat',
    owner: 'household-identity', action: 'activity.record', kind: 'command', effectTarget: 'activity.seat' });
  const capture = await captureExpressAssembly({ Router: express.Router, catalog, assemble() {
    return express().use('/api/v1', markHttpMiddleware((_req, res) => res.sendStatus(403),
      [{ method: 'POST', path: '/piano/activity/seat' }]));
  } });
  expect(capture.mounted).toEqual([expect.objectContaining({ surfaceId: 'unattributed-http', unboundTerminal: true })]);
  expect(checkSurfaceCoverage({ catalog, ...capture }).ok).toBe(false);
});

it('keeps the journalist legacy job refusal ahead of both actual routes', async () => {
  const catalog = new ActionCatalog();
  const effects = [];
  const capture = await captureExpressAssembly({ Router: express.Router, catalog, assemble() {
    const router = createJournalistRouter({
      trigger: async input => { effects.push(input); return true; },
      resolveUsername: username => username,
      morning: async input => { effects.push(input); return { date: input.date, delivery: { success: true, messageId: 'message' } }; },
    }, { logger: { warn() {}, info() {} } });
    return express().use((req, _res, next) => { req.personal = req.get('x-test-personal'); next(); })
      .use('/journalist', router);
  } });
  expect(capture.opaque).toEqual([]);
  expect(capture.mounted.map(row => row.operation)).toEqual(expect.arrayContaining(['GET /journalist/morning', 'GET /journalist/trigger']));
  await request(capture.result).get('/journalist/trigger?chatId=chat').set('x-test-personal', 'yes').expect(403);
  await request(capture.result).get('/journalist/morning?user=person&date=2026-01-01').set('x-test-personal', 'yes').expect(403);
  expect(effects).toEqual([]);
  await request(capture.result).get('/journalist/trigger?chatId=chat').expect(200);
  await request(capture.result).get('/journalist/morning?user=person&date=2026-01-01').expect(200);
  expect(effects).toEqual([{ chatId: 'chat' }, { requestedUsername: 'person', date: '2026-01-01' }]);
});

it('captures the profile editor and the single-household magazine agent without a listener', async () => {
  const { mounted, opaque, registrations } = await captureUnscoped();
  expect(opaque).toEqual([]);
  expect(mounted.map(row => row.operation).sort()).toEqual([
    'GET /api/v1/admin/access/membership', 'HEAD /api/v1/admin/access/membership',
    'POST /api/v1/admin/access/membership/activate', 'POST /api/v1/admin/access/membership/preview',
    'POST /api/v1/agents/paged-media-toc/run', 'POST /api/v1/agents/paged-media-toc/run-background',
    'POST /api/v1/agents/paged-media-toc/run-stream',
  ]);
  expect(registrations.contracts.map(row => row.operation).sort()).toEqual(mounted.map(row => row.operation).sort());
  for (const row of mounted) {
    if (row.operation.includes('/agents/')) {
      const action = 'agents.paged-media-toc.' + row.operation.split('/').at(-1) + '.write';
      expect(row.mountedBinding?.action).toBe(action);
      expect(registrations.actions.find(entry => entry.id === action)).toMatchObject({
        scope: 'person', relationship: 'subject', authority: 'admin', proof: ['session'], callerKinds: ['account'],
      });
    } else {
      expect(row.mountedBinding?.action).toBe(row.operation.startsWith('POST') ? 'access.policy.write' : 'access.policy.read');
    }
  }
});

it('keeps what a household configured and what its callers sent out of every generated file', async () => {
  const canary = 'canary-household';
  const household = { [canary + '-phone']: { label: canary + '-label', owner: canary + '-person' } };
  const seen = [];
  const capture = await captureExpressAssembly({ Router: express.Router, catalog: new ActionCatalog(), assemble() {
    return express().use(express.json()).use('/api/v1/device', createDeviceRouter({
      phoneInbox: { serves: id => Object.hasOwn(household, id), authorize: () => ({ ok: true }) },
      phoneNfcAdmin: { handle: async input => { seen.push(JSON.stringify(input)); return { status: household[canary + '-phone'] }; } },
    }));
  } });
  const answer = await request(capture.result).post(`/api/v1/device/${canary}-phone/nfc/admin?note=${canary}-query`)
    .set('X-Device-Token', canary + '-token').send({ op: 'read', uid: canary + '-tag' }).expect(200);
  // The request really carried household data through the captured router.
  expect(seen.join()).toContain(canary);
  expect(answer.text).toContain(canary);

  const report = inventory(capture);
  const generated = { ...report, ownerIndex: inventoryOwnerIndex(report.rows), bindings: [] };
  const source = report.rows.find(row => row.operation === 'POST /api/v1/device/:deviceId/nfc/admin').source;
  const { root } = generated.ownerIndex.find(entry => entry.source === source) ?? {};
  const scaffold = scaffoldApiContract({ owner: root ?? '__backend', mode: 'dry-run', inventory: generated });
  const coverage = checkApiContracts({ inventory: generated, compiled: { operations: [], permissions: [], issues: [] }, baseline: {}, mode: 'ci' });
  for (const [name, file] of Object.entries({ generated, scaffold, coverage })) {
    const text = JSON.stringify(file);
    expect(text, name).toContain('/api/v1/device/:deviceId/nfc/admin');
    expect(text, name).not.toContain(canary);
  }
  expect(scaffold.writes).toEqual([]);
});

it('retains only verified assembly revisions for CI and leaves legacy inventories local', () => {
  const revision = 'a'.repeat(40);
  const stale = 'b'.repeat(40);
  const names = ['disabled', 'starter', 'reviewed', 'configured', 'single'];
  const capture = {
    revision,
    captures: Object.fromEntries(names.map(name => [name, { revision, privateData: 'withheld' }])),
    assemblies: Object.fromEntries(names.map(name => [name, ['key']])),
  };
  const inventory = captureProvenance(capture);
  expect(inventory).toEqual({ revision, assemblyRevisions: Object.fromEntries(names.map(name => [name, revision])) });
  expect(inventoryRevision(inventory, revision)).toBe(revision);
  expect(() => inventoryRevision(inventory, stale)).toThrow(/five inventory captures/);
  expect(captureProvenance({})).toEqual({});
  expect(() => inventoryRevision({ revision }, revision)).toThrow(/five inventory captures/);
  for (const name of names) {
    const mixed = structuredClone(capture);
    mixed.captures[name].revision = stale;
    expect(() => captureProvenance(mixed)).toThrow(/five inventory captures/);
    delete mixed.captures[name];
    expect(() => captureProvenance(mixed)).toThrow(/five inventory captures/);
    const partial = structuredClone(inventory);
    delete partial.assemblyRevisions[name];
    expect(() => inventoryRevision(partial, revision)).toThrow(/five inventory captures/);
  }
});
