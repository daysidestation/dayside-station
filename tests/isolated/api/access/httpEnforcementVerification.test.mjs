import express from 'express';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { permissionGate } from '#api/middleware/permissionGate.mjs';
import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';

async function fixture() {
  const catalog = createFoundationActionCatalog();
  const effect = vi.fn();
  let live = true;
  const member = { householdId: 'home', personId: 'p', accountId: 'a', roles: ['member'], active: true };
  const grants = ['art.write', 'school.read'].map(action => ({
    id: action, action, scope: 'household', effect: 'allow', grantee: { kind: 'account', id: 'a' },
  }));
  const runtime = {
    catalog, routes: { enabledFor: () => true, isCurrent: () => true },
    sessionStore: { resolve: () => live },
    accessService: new AccessService({
      catalog, memberships: { forAccount: () => member }, clock: () => 1,
      policies: { read: () => ({ householdId: 'home', revision: 1, grants }) },
    }),
  };
  const { result } = await captureExpressAssembly({
    Router: express.Router, catalog, policyRuntime: () => ({ runtime, primary: 'home', enforce: true }),
    assemble() {
      const app = express();
      app.use(express.json());
      app.use((req, _res, next) => {
        req.householdId = 'home';
        req.authIdentity = { householdId: 'home', actor: { kind: 'account', id: 'a' },
          session: { id: 's' }, evidence: [{ kind: 'session', ref: 's', expiresAt: 100 }] };
        next();
      });
      app.use('/api/v1', permissionGate({ requireAdmission: true,
        appRoutes: { art: ['art/*'], school: ['school/*'] },
        inheritedAdmission: (...args) => runtime.inheritedAdmission(...args) }));
      app.use((req, _res, next) => {
        if (req.get('test-revoke-session')) live = false;
        next();
      });
      const handle = (_req, res) => { effect(); res.sendStatus(204); };
      app.post('/api/v1/art/:householdId/images', handle);
      app.get('/api/v1/school/learner/x', handle);
      app.get('/api/v1/school/:group/x', handle);
      return app;
    },
  });
  return { app: request(result), effect };
}

it('rechecks a live session between successful admission and command dispatch', async () => {
  const { app, effect } = await fixture();
  const path = '/api/v1/art/home/images';
  await app.post(path).expect(204);
  await app.post(path).set('test-revoke-session', 'yes').expect(403);
  await app.post(path).expect(403);
  expect(effect).toHaveBeenCalledTimes(1);
});

it('rejects foreign household selectors before executing a granted command', async () => {
  const { app, effect } = await fixture();
  await app.post('/api/v1/art/other/images').expect(403);
  await app.post('/api/v1/art/home/images?hid=other').expect(403);
  await app.post('/api/v1/art/home/images').send({ homeId: 'other' }).expect(403);
  expect(effect).not.toHaveBeenCalled();
});

it('blocks a pending literal even when an overlapping mapped route has a live grant', async () => {
  const { app, effect } = await fixture();
  await app.get('/api/v1/school/general/x').expect(204);
  await app.get('/api/v1/school/learner/x').expect(503, { code: 'access_surface_unavailable' });
  await app.head('/api/v1/school/learner/x').expect(503);
  expect(effect).toHaveBeenCalledTimes(1);
});
