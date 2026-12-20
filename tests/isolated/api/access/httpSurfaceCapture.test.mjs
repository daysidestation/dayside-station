import { createRequire } from 'node:module';
import { routerHandoff } from '#system/http/routerHandoff.mjs';
import { it, expect, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { ActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';
import { checkSurfaceCoverage, inspectRuntimeSurfaces } from '#composition/access/surfaceCatalog.mjs';
import { withRequestContext } from '#system/http/middleware/requestContext.mjs';
import { fixedHttpRefusal } from '#system/http/fixedHttpRefusal.mjs';
it('reports every runtime channel and preserves failed or malformed inventory as opaque', () => {
  const http = {
    mounted: [{ channel: 'http', surfaceId: 'probe', operation: 'GET /healthz' }],
    opaque: [],
    registrations: { actions: [], projections: [], surfaces: [] },
  };
  const route = { channel: 'cli', surfaceId: 'probe', operation: 'health' };
  const readCli = vi.fn(() => ({ mounted: [route], opaque: [] }));
  const readJob = () => { throw Object.assign(new Error('fixture error'), { code: 'fixture_unavailable' }); };
  const readers = new Map([
    ['spa', () => ({ mounted: [] })],
    ['ws', () => ({ mounted: [], opaque: [] })],
    ['cli', readCli],
    ['job', readJob],
  ]);
  const onError = vi.fn();
  expect(inspectRuntimeSurfaces(null, readers, onError)).toBeNull();
  expect(inspectRuntimeSurfaces(http, readers, onError)).toEqual({
    mounted: [...http.mounted, route],
    opaque: ['spa', 'job', 'mqtt'].map(channel => ({ channel, reason: 'runtime_inventory_unavailable' })),
    registrations: http.registrations,
  });
  expect(readCli).toHaveBeenCalledExactlyOnceWith(http.mounted);
  expect(onError).toHaveBeenCalledExactlyOnceWith('job', 'fixture_unavailable');
});

it('captures nested Express registrations, literal mount aliases and dynamically registered verbs', async () => {
  const catalog = new ActionCatalog([{ id: 'fixture.read', scope: 'household', callerKinds: ['account'], surfaces: ['browser'], proof: ['session'] }]);
  catalog.registerProjection({ id: 'fixture-view', action: 'fixture.read', audience: 'actor' });
  for (const operation of ['GET /one/items/:id', 'HEAD /one/items/:id', 'GET /alternate/items/:id']) {
    catalog.registerSurface({ channel: 'http', surfaceId: 'fixture', operation, owner: 'fixture', kind: 'data',
      action: 'fixture.read', projectionId: 'fixture-view' });
  }
  const original = express.Router.prototype.use;
  const { result: app, mounted, opaque } = await captureExpressAssembly({ Router: express.Router, catalog, assemble: async () => {
    const app = express();
    const api = express.Router();
    const leaf = express.Router();
    await Promise.resolve();
    const endpoint = (_req, res) => res.json({ result: 'fixture' });
    for (const operation of ['get', 'post']) leaf[operation]('/items/:id', endpoint);
    api.use(['/one', '/alternate'], withRequestContext(leaf));
    app.use('/api/v1', api);
    return app;
  } });
  expect(express.Router.prototype.use).toBe(original);
  expect(opaque).toEqual([]);
  const report = checkSurfaceCoverage({ catalog, mounted });
  expect(report.unmounted).toEqual([]);
  expect(report.unclassified.map(row => row.operation).sort()).toEqual([
    'HEAD /api/v1/alternate/items/:id', 'POST /api/v1/alternate/items/:id', 'POST /api/v1/one/items/:id',
  ]);
  await request(app).head('/api/v1/one/items/value').expect(200);
  await request(app).post('/api/v1/alternate/items/value').expect(200);
});

it('keeps conflicting HTTP ownership without explicit caller variants opaque', async () => {
  const catalog = new ActionCatalog([{ id: 'fixture.write', scope: 'household', callerKinds: ['account'], surfaces: ['browser'], proof: ['session'] }]);
  for (const surfaceId of ['one', 'two']) {
    catalog.registerSurface({ surfaceId, channel: 'http', operation: 'POST /items',
      action: 'fixture.write', owner: 'fixture', kind: 'command', effectTarget: 'item' });
  }
  const { mounted, opaque } = await captureExpressAssembly({ Router: express.Router, catalog, assemble: () =>
    express().post('/items', (_req, res) => res.sendStatus(204)) });
  expect(mounted).toEqual([{ channel: 'http', surfaceId: 'unattributed-http', operation: 'POST /items',
    source: 'tests/isolated/api/access/httpSurfaceCapture.test.mjs' }]);
  expect(opaque).toEqual([{ channel: 'http', parentPath: '/items', reason: 'ambiguous_registration' }]);
});

it('restores Express after failure and reports a mount with a nonliteral path', async () => {
  const original = express.Router.prototype.use;
  const catalog = new ActionCatalog();
  await expect(captureExpressAssembly({ Router: express.Router, catalog, assemble: () => { throw new Error('failed assembly'); } })).rejects.toThrow('failed assembly');
  expect(express.Router.prototype.use).toBe(original);
  const { opaque } = await captureExpressAssembly({ Router: express.Router, catalog, assemble: () => {
    const app = express();
    const child = express.Router();
    child.get('/child', (_req, res) => res.sendStatus(200));
    app.use(/^\/alias(?:\/|$)/, child);
    return app;
  } });
  expect(opaque).toMatchObject([{ channel: 'http', parentPath: '/', reason: 'nonliteral_router_mount' }]);
  expect(checkSurfaceCoverage({ catalog, mounted: [], opaque }).ok).toBe(false);
});

it('reports the exact wildcard route when Express accepts methods without separate handlers', async () => {
  const catalog = new ActionCatalog();
  const { opaque } = await captureExpressAssembly({ Router: express.Router, catalog, assemble: () => {
    const child = express.Router();
    child.all(['/input', '/upload'], (_req, res) => res.sendStatus(204));
    return express().use('/commands', child);
  } });
  expect(opaque).toEqual(['/commands/input', '/commands/upload'].map(path => ({
    channel: 'http', parentPath: '/commands', operation: '* ' + path, reason: 'wildcard_method',
  })));
});

it('leaves unregistered and nonliteral fixed prefixes opaque', async () => {
  const catalog = new ActionCatalog();
  const refuse = fixedHttpRefusal(403, 'Unavailable');
  const capture = await captureExpressAssembly({ Router: express.Router, catalog, assemble: () => express()
    .use(['/literal', '/dynamic/:target', /^\/regular-expression/], refuse) });
  expect(capture.mounted).toEqual([]);
  expect(capture.opaque).toEqual([
    { channel: 'http', parentPath: '/literal', reason: 'unverified_fixed_prefix' },
    { channel: 'http', parentPath: '/dynamic/:target', reason: 'nonliteral_terminal_mount' },
    { channel: 'http', parentPath: '/', reason: 'nonliteral_terminal_mount' },
  ]);
});

it('distinguishes guard handoffs, explicit HEAD and duplicate terminal routes', async () => {
  const { mounted, opaque } = await captureExpressAssembly({
    Router: express.Router, catalog: new ActionCatalog(), assemble() {
      const guard = express.Router();
      guard.get('/guard-only', routerHandoff);
      guard.get('/read', routerHandoff);
      const end = (_req, res) => res.end();
      return express().use(guard).head('/read', end).get('/read', end)
        .get('/duplicate', end).get('/duplicate', end)
        .use('/nested', express.Router().all('/disabled', fixedHttpRefusal(403, 'disabled')));
    },
  });
  expect(opaque).toEqual([]);
  expect(mounted.map(row => row.operation)).toEqual([
    'HEAD /read', 'GET /read', 'GET /duplicate', 'HEAD /duplicate',
    'GET /duplicate', 'HEAD /duplicate', '* /nested/disabled',
  ]);
});

it('traces workspace app modules mounted under the backend Express installation', async () => {
  const backend = createRequire(new URL('../../../../__backend/package.json', import.meta.url))('express');
  const workspace = createRequire(new URL('../../../../package.json', import.meta.url))('express');
  const { mounted, opaque } = await captureExpressAssembly({
    Router: backend.Router, catalog: new ActionCatalog(), assemble() {
      const leaf = workspace.Router().post('/save', (_req, res) => res.end());
      return backend().use('/api', workspace.Router().use('/module', leaf));
    },
  });
  expect(opaque).toEqual([]);
  expect(mounted.map(row => row.operation)).toEqual(['POST /api/module/save']);
});

it('leaves declared variants without a dispatcher registry ambiguous', async () => {
  const operation = 'POST /items';
  const catalog = { inventory: () => ({ surfaces: ['map', 'remove'].map(variant => ({
    channel: 'http', surfaceId: 'fixture', operation, variant,
  })) }) };
  const { mounted, opaque } = await captureExpressAssembly({ Router: express.Router, catalog, assemble: () =>
    express.Router().post('/items', (_req, res) => res.end()) });
  expect(mounted).toMatchObject([{ channel: 'http', surfaceId: 'unattributed-http', operation }]);
  expect(opaque).toContainEqual({ channel: 'http', parentPath: '/items', reason: 'ambiguous_registration' });
});
