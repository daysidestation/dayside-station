import { createServer, METHODS } from 'node:http';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import express from 'express';
import request from 'supertest';
import { expect, it } from 'vitest';
import { createProxyRouter, createProxyPassthroughHandlers } from '#api/v1/routers/proxy.mjs';
import { ProxyService } from '#system/proxy/ProxyService.mjs';
import { ActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';
import { compileContracts } from '#composition/access/contractCatalog.mjs';
import { validateApiDocument } from '#composition/access/openApiValidation.mjs';
import { checkSurfaceCoverage } from '#composition/access/surfaceCatalog.mjs';
import { inventory } from '../../../../scripts/access/api-inventory.mjs';
import { PlaybackAudiencePolicy } from '../../../../__app_modules/media/media-library/server/application/PlaybackAudiencePolicy.mjs';

const prefixes = ['plex', 'plex-live', 'plex-live-art', 'immich', 'reddit', 'komga', 'abs', 'immich-archive'];
const methods = METHODS.filter(method => method !== 'CONNECT');
const readMethods = ['GET', 'HEAD'];
const action = { id: 'media.play', scope: 'household', callerKinds: ['account'], surfaces: ['browser'], proof: ['session'] };
const canonical = '/api/v1/proxy';

it('binds exact proxy prefixes and refuses unsupported methods and alternate mounts before upstream delivery', async () => {
  const effects = [];
  const upstream = createServer((req, res) => {
    effects.push({ method: req.method, url: req.url, provider: req.headers['x-fixture-provider'], range: req.headers.range });
    res.setHeader('Content-Type', 'text/plain');
    res.end(req.method === 'HEAD' ? undefined : 'fixture media');
  });
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  try {
    const catalog = new ActionCatalog([action]);
    const service = new ProxyService({ logger: {} });
    for (const prefix of prefixes) {
      const name = prefix === 'abs' ? 'audiobookshelf' : prefix;
      service.register({ getServiceName: () => name, getBaseUrl: () => `http://127.0.0.1:${upstream.address().port}`,
        isConfigured: () => true, kind: prefix === 'immich-archive' ? 'immich' : undefined,
        getAuthHeaders: () => ({ 'x-fixture-provider': name }), getRetryConfig: () => ({ maxRetries: 0 }) });
    }
    let scoped = true;
    let current = true;
    let target = null;
    let delivery = 'play';
    const actor = { householdId: 'home', membership: { personId: 'person' } };
    const policy = new PlaybackAudiencePolicy({ ownerId: 'home', current: () => current,
      evaluator: { check: input => ({ effect: input.resource.id === target && input.operation === delivery ? 'allow' : 'deny' }) },
      runAuthorized: async (input, invoke) => await input.revalidate() && invoke(),
    });
    const backendRouter = createRequire(new URL('../../../../__backend/package.json', import.meta.url))('express').Router;
    const capture = await captureExpressAssembly({ Router: backendRouter, catalog, assemble() {
      const app = express().use((req, _res, next) => {
        if (scoped && req.get('x-no-proof') !== 'true') req.authorizePlayback = (itemId, operation) => policy.authorizePlayback({ actor, audience: 'person', itemId, operation });
        next();
      });
      const router = createProxyRouter({ scopedAuth: { catalog, routes: { enabledFor: () => scoped } },
        passthroughHandlers: createProxyPassthroughHandlers(service), compositeHeroService: { get: async () => ({ kind: 'invalid' }) } });
      return app.use(canonical, router).use('/alias', router);
    } });
    const observed = capture.mounted.filter(row => row.surfaceId === 'http.proxy');
    expect(observed).toHaveLength(prefixes.length * methods.length * 2);
    expect(capture.mounted.filter(row => row.unboundTerminal && row.operation.includes('/alias/'))).toHaveLength(observed.length);
    for (const prefix of prefixes) for (const method of methods) for (const suffix of ['', '/*splat']) {
      const operation = `${method} ${canonical}/${prefix}${suffix}`;
      const row = observed.find(row => row.operation === operation);
      expect(row).toBeDefined();
      expect(catalog.surface(row)).toMatchObject(readMethods.includes(method)
        ? { action: 'media.play', kind: 'command', effectTarget: 'media.delivery' }
        : { action: undefined, kind: 'unavailable' });
      expect(Boolean(row.unavailable)).toBe(!readMethods.includes(method));
    }
    expect(checkSurfaceCoverage({ catalog, mounted: observed }).ok).toBe(true);
    expect(inventory({ mounted: observed, registrations: catalog.inventory() }).issues).toEqual([]);

    for (const prefix of prefixes) {
      // Authorize only this complete provider target, including its query.
      target = `/${prefix}/folder/media?variant=one`;
      await request(capture.result).get(`${canonical}${target}`).expect(200, 'fixture media');
      await request(capture.result).head(`${canonical}${target}`).expect(200);
      const before = structuredClone(effects);
      await request(capture.result).get(`${canonical}/${prefix}/folder/media?variant=two`).expect(403);
      await request(capture.result).get(`/alias${target}`).expect(403);
      await request(capture.result).get(`${canonical}${target}`).set('x-no-proof', 'true').expect(403);
      for (const method of ['post', 'put', 'delete', 'patch', 'options', 'trace', 'propfind']) {
        await request(capture.result)[method](`${canonical}${target}`).expect(403);
        await request(capture.result)[method](`${canonical}/${prefix}`).expect(403);
      }
      expect(effects).toEqual(before);
      target = `/${prefix}`;
      await request(capture.result).get(`${canonical}${target}`).expect(200);
      await request(capture.result).head(`${canonical}${target}`).expect(200);
    }
    expect(effects).toHaveLength(prefixes.length * 4);
    expect(effects[0]).toEqual({ method: 'GET', url: '/folder/media?variant=one', provider: 'plex', range: undefined });
    target = '/plex/image?w=20&h=30';
    await request(capture.result).get(`${canonical}${target}`).expect(200);
    expect(effects.at(-1).url).toBe('/photo/:/transcode?width=20&height=30&upscale=1&url=%2Fimage');
    // Explicit GET stop is a real provider command used by the HLS player.
    target = '/plex/video/:/transcode/universal/stop?session=fixture';
    await request(capture.result).get(`${canonical}${target}`).expect(200);
    expect(effects.at(-1).url).toBe('/video/:/transcode/universal/stop?session=fixture');
    target = '/plex?variant=one';
    await request(capture.result).get(`${canonical}${target}`).expect(200);
    expect(effects.at(-1).url).toBe('/?variant=one');
    target = '/PLEX/folder/media';
    await request(capture.result).get(`${canonical}${target}`).expect(200);
    const refused = structuredClone(effects);
    target = `/plex//127.0.0.1:${upstream.address().port}/other`;
    await request(capture.result).get(`${canonical}${target}`).expect(403);
    target = '/komga/composite/book/1';
    await request(capture.result).get(`${canonical}${target}`).expect(400);
    expect(effects).toEqual(refused);
    target = '/plex/movie'; delivery = 'range';
    await request(capture.result).get(`${canonical}${target}`).set('Range', 'bytes=0-9').expect(200);
    expect(effects.at(-1).range).toBe('bytes=0-9');
    const before = structuredClone(effects);
    current = false;
    await request(capture.result).get(`${canonical}${target}`).set('Range', 'bytes=0-9').expect(403);
    expect(effects).toEqual(before);
    scoped = false;
    await request(capture.result).put('/alias/plex/legacy').expect(200);
    expect(effects.at(-1)).toMatchObject({ method: 'PUT', url: '/legacy', provider: 'plex' });

    // The declared prefix shapes can be represented in OpenAPI 3.2, including
    // methods beyond the standard fields, without manufacturing a wildcard grant.
    const rows = inventory({ mounted: observed, registrations: catalog.inventory() }).rows;
    const operations = rows.map((row, index) => ({ surfaceId: row.surfaceId, channel: 'http', operation: row.operation,
      variant: '', operationId: `proxy.fixture.${index}`, action: row.action, access: row.action ? 'protected' : 'refused',
      ...(row.action ? {} : { reason: 'Scoped playback only supports GET and HEAD' }),
      http: { ...(row.action ? { security: [{ session: [] }] } : {}), responses: { [row.action ? '200' : '403']: { description: row.action ? 'Media delivery' : 'Refused' } } } }));
    const manifest = { version: 1, owner: '__backend', operations,
      permissions: [{ ...action, label: 'Fixture permission', serviceId: 'proxy', resourceType: 'media', defaultRoles: [], sensitive: true, effects: ['read', 'write', 'execute'], resolver: 'media' }] };
    const resolvers = { media: () => ({ type: 'media', id: 'fixture', householdId: 'home' }) };
    const invalid = structuredClone(manifest);
    Object.assign(invalid.operations.find(row => row.operation === `PROPFIND ${canonical}/plex`),
      { access: 'protected', action: 'media.play', http: { security: [{ session: [] }], responses: { 200: { description: 'OK' } } } });
    expect(compileContracts({ catalog, rows, manifests: [invalid], resolvers }).issues.map(issue => issue.code))
      .toEqual(expect.arrayContaining(['invalid_refusal', 'invalid_http_operation']));
    const reviewed = structuredClone(manifest);
    reviewed.permissions[0].resolver = 'registered.dispatch';
    for (const operation of reviewed.operations.filter(row => row.action)) {
      operation.registeredDispatch = { owner: 'proxy', kind: 'command', effectTarget: 'media.delivery' };
    }
    const originalBinding = catalog.surface(rows.find(row => row.action));
    const joined = compileContracts({ catalog, rows, manifests: [reviewed], resolvers });
    expect(joined.issues).toEqual([]);
    expect(catalog.surface(originalBinding)).toBe(originalBinding);
    scoped = true; current = true; target = '/plex/movie'; delivery = 'play';
    await request(capture.result).get(`${canonical}${target}`).expect(200);
    const joinedEffects = structuredClone(effects);
    await request(capture.result).get(`${canonical}${target}?changed=1`).expect(403);
    await request(capture.result).get(`/alias${target}`).expect(403);
    await request(capture.result).get(`${canonical}${target}`).set('x-no-proof', 'true').expect(403);
    expect(effects).toEqual(joinedEffects);
    const joinedInventory = inventory({ mounted: observed, registrations: catalog.inventory() });
    expect(joinedInventory.issues).toEqual([]);
    expect(joinedInventory.rows).toHaveLength(rows.length);
    expect(checkSurfaceCoverage({ catalog, mounted: observed }).ok).toBe(true);
    for (const mutate of [
      m => { m.operations.find(row => row.action).registeredDispatch.owner = 'other'; },
      m => { m.operations.find(row => row.action).registeredDispatch.effectTarget = 'other'; },
      m => { m.operations.find(row => row.action).action = 'other'; },
      m => { m.permissions[0].proof = ['device']; },
      m => { m.permissions[0].scope = 'person'; },
      m => { m.permissions[0].effects = ['read']; },
      m => { m.permissions[0].defaultRoles = ['member']; },
      m => { m.operations.find(row => row.action).registeredDispatch.kind = 'data'; },
      m => { m.owner = '__capabilities/device-dispatch'; },
    ]) {
      const mismatch = structuredClone(reviewed);
      mutate(mismatch);
      expect(compileContracts({ catalog, rows, manifests: [mismatch], resolvers }).issues.length).toBeGreaterThan(0);
      expect(catalog.surface(originalBinding)).toBe(originalBinding);
    }
    const compiled = compileContracts({ catalog, rows, manifests: [manifest], resolvers });
    expect(compiled.issues).toEqual([]);
    expect(validateApiDocument(compiled.openApi)).toEqual([]);
    expect(compiled.openApi.paths[`${canonical}/plex`].get).toBeDefined();
    expect(compiled.openApi.paths[`${canonical}/plex/{splat}`].additionalOperations.PROPFIND['x-dayside-iam'].variants[''].access).toBe('refused');
    scoped = true; current = true; target = '/plex/movie'; delivery = 'play';
    const retired = structuredClone(effects);
    await request(capture.result).get(`${canonical}${target}`).expect(403);
    expect(effects).toEqual(retired);
  } finally {
    upstream.closeAllConnections();
    await new Promise(resolve => upstream.close(resolve));
  }
});
