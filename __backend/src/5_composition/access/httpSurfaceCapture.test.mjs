import { createRequire } from 'node:module';
import express from 'express';
import { expect, it } from 'vitest';
import { ActionCatalog } from '#apps/auth/ActionCatalog.mjs';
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
