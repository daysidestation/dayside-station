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
    const { declaration, errors } = expandContractManifest({ ...manifest, operations: [] });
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
