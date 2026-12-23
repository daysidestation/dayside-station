import { createRequire } from 'node:module';
import express from 'express';
import request from 'supertest';
import { expect, it } from 'vitest';
import { ActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { markAddressHandoff } from '#system/http/terminalHttpMount.mjs';
import { captureExpressAssembly } from './httpSurfaceCapture.mjs';

const workspaceExpress = createRequire(new URL('../../../../package.json', import.meta.url))('express');

it('captures mounted sources with either Express installation as the entry point', async () => {
  const expected = [
    { operation: 'GET /api/v1/household/workspace', source: '__backend/src/5_composition/access/httpSurfaceCapture.test.mjs' },
    { operation: 'HEAD /api/v1/household/workspace', source: '__backend/src/5_composition/access/httpSurfaceCapture.test.mjs' },
    { operation: 'GET /api/v1/household/backend', source: '__backend/src/5_composition/access/httpSurfaceCapture.test.mjs' },
    { operation: 'HEAD /api/v1/household/backend', source: '__backend/src/5_composition/access/httpSurfaceCapture.test.mjs' },
  ].map(row => expect.objectContaining({
    ...row, sourceOwner: '__backend', surfaceId: 'http.household',
    mountedBinding: expect.objectContaining({ action: 'household.read', kind: 'data' }),
  }));

  const prototypes = [...new Set([workspaceExpress.Router.prototype, express.Router.prototype])];
  const originals = prototypes.map(prototype => ({ use: prototype.use, route: prototype.route }));
  for (const Router of [workspaceExpress.Router, express.Router]) {
    const catalog = new ActionCatalog([]);
    const capture = await captureExpressAssembly({
      Router, catalog, policyRuntime: () => ({ runtime: { catalog }, primary: 'fixture', enforce: true }),
      assemble() {
        const app = workspaceExpress();
        const workspace = workspaceExpress.Router();
        workspace.get('/workspace', (_req, res) => res.json({ users: [] }));
        const backend = express.Router();
        backend.get('/backend', (_req, res) => res.json({ users: [] }));
        app.use('/api/v1/household', workspace, backend);
        return app;
      },
    });
    expect(capture.opaque).toEqual([]);
    expect(capture.mounted).toHaveLength(expected.length);
    expect(capture.mounted).toEqual(expect.arrayContaining(expected));
    for (const [index, prototype] of prototypes.entries()) {
      expect(prototype.use).toBe(originals[index].use);
      expect(prototype.route).toBe(originals[index].route);
    }
  }
});

it('lists an address once when a router in front of its owner answers only some requests, and checks both', async () => {
  const build = () => {
    const extra = express.Router(), main = express.Router();
    extra.get('/image{/*splat}', (req, res, next) => (req.path.includes('starter') ? res.send('starter') : next()));
    extra.get('/only-here', (_req, res) => res.send('extra'));
    main.get('/image{/*splat}', (_req, res) => res.send('owner'));
    const app = express();
    app.use('/api/v1/canvas', [markAddressHandoff(extra), main]);
    return app;
  };
  const catalog = new ActionCatalog([]);
  const capture = await captureExpressAssembly({ Router: express.Router, catalog, assemble: async () => build(),
    policyRuntime: () => ({ runtime: { catalog, routes: { enabledFor: () => true, isCurrent: () => true } }, primary: 'fixture', enforce: true }) });
  const gets = capture.mounted.map(({ operation }) => operation).filter(operation => operation.startsWith('GET'));
  expect(gets.sort()).toEqual(['GET /api/v1/canvas/image{/*splat}', 'GET /api/v1/canvas/only-here']);
  // The marker changes the list, not the check: nobody is signed in, so neither router answers.
  for (const path of ['image/a', 'image/starter', 'only-here']) {
    const response = await request(capture.result).get('/api/v1/canvas/' + path);
    expect([401, 403], path).toContain(response.status);
    expect(['owner', 'starter', 'extra']).not.toContain(response.text);
  }
});
