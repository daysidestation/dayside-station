import express from 'express';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';
import { checkSurfaceCoverage } from '#composition/access/surfaceCatalog.mjs';
import { fixedHttpRefusal } from '#system/http/fixedHttpRefusal.mjs';

async function fixture() {
  const catalog = createFoundationActionCatalog();
  const effect = vi.fn();
  const runAuthorized = vi.fn(async (_, execute) => execute());
  const runtime = { catalog, accessService: { runAuthorized,
    resolveDataContext: (ctx, action) => runAuthorized({ ctx, action }, () => ({})) }, routes: { enabledFor: () => true, isCurrent: () => true },
    sessionStore: { resolve: () => true } };
  const capture = await captureExpressAssembly({
    Router: express.Router, catalog, policyRuntime: () => ({ runtime, primary: 'home', enforce: true }),
    assemble() {
      const app = express();
      app.use((req, _res, next) => {
        req.householdId = 'home';
        if (req.get('test-user')) req.authIdentity = { householdId: 'home', actor: { kind: 'account', id: 'a' }, session: { id: 's' } };
        next();
      });
      const router = express.Router();
      router.get('/images', (_req, res) => { effect(); res.send('ok'); });
      app.use('/api/v1/art', router);
      app.post('/api/v1/printer/run', (_req, res) => { effect(); res.end(); });
      app.get('/api/v1/unknown-family/x', (_req, res) => res.end());
      app.get('/api/v1/school/learner/x', (_req, res) => res.end());
      app.route('/api/v1/test/{*splat}').all( fixedHttpRefusal(404, 'closed'));
      return app;
    },
  });
  return { ...capture, effect, runAuthorized, catalog };
}

it('enforces inherited grants on the mounted handler, including implicit HEAD', async () => {
  const { result, effect, runAuthorized } = await fixture();
  await request(result).get('/api/v1/art/images').expect(401);
  await request(result).head('/api/v1/art/images').expect(401);
  expect(effect).not.toHaveBeenCalled();
  await request(result).get('/api/v1/art/images').set('test-user','x').expect(200);
  expect(runAuthorized.mock.calls[0][0].action).toBe('art.read');
  runAuthorized.mockRejectedValueOnce({ code: 'forbidden' });
  await request(result).post('/api/v1/printer/run').set('test-user','x').expect(403);
  expect(effect).toHaveBeenCalledTimes(1);
});

it('distinguishes missing policy, unresolved enforcement and a verified refusal', async () => {
  const { catalog, mounted } = await fixture();
  const report = checkSurfaceCoverage({ catalog, mounted });
  expect(report.unclassified.map(row => row.operation)).toEqual(['GET /api/v1/unknown-family/x','HEAD /api/v1/unknown-family/x']);
  expect(report.pendingEnforcement.map(row => row.operation)).toEqual(['GET /api/v1/school/learner/x','HEAD /api/v1/school/learner/x']);
  expect(report.ok).toBe(false);
  expect(mounted.find(row => row.operation.startsWith('* ')).unavailable).toBe(true);
});

it('checks mapped app grants against current policy before the router and again at dispatch', async () => {
  const { permissionGate } = await import('#api/middleware/permissionGate.mjs');
  const { AccessService } = await import('#apps/auth/AccessService.mjs');
  const catalog = createFoundationActionCatalog();
  const member = { householdId: 'home', personId: 'p', accountId: 'a', roles: ['member'], active: true };
  const read = vi.fn();
  const consume = vi.fn(() => true);
  catalog.registerAction({ id: 'art.write', scope: 'household', callerKinds: ['account'],
    proof: ['session'], surfaces: ['browser'], checks: ['one-shot'] });
  let grants = [{ id: 'allow', action: 'art.read', scope: 'household', effect: 'allow', grantee: { kind: 'account', id: 'a' } }];
  grants.push({ ...grants[0], id: 'write', action: 'art.write' });
  const runtime = {
    catalog, routes: { enabledFor: () => true, isCurrent: () => true }, sessionStore: { resolve: () => true },
    accessService: new AccessService({ catalog, domains: { 'one-shot': { check: () => ({ effect: 'allow', reason: 'approved', consume }) } }, memberships: { forAccount: () => member },
      policies: { read: () => ({ householdId: 'home', revision: 1, grants }) }, clock: () => 1 }),
  };
  const { result } = await captureExpressAssembly({
    Router: express.Router, catalog, policyRuntime: () => ({ runtime, primary: 'home', enforce: true }),
    assemble() {
      const app = express();
      app.use((req, _res, next) => {
        req.householdId = 'home';
        req.authIdentity = { householdId: 'home', actor: { kind: 'account', id: 'a' }, session: { id: 's' },
          evidence: [{ kind: 'session', ref: 's', expiresAt: 100 }] };
        next();
      });
      app.use('/api/v1', permissionGate({ requireAdmission: true, appRoutes: { art: ['art/*'] },
        inheritedAdmission: (...args) => runtime.inheritedAdmission(...args) }));
      app.use((req, _res, next) => { if (req.get('test-revoke')) grants = []; next(); });
      app.post('/api/v1/art/images/:id', (_req, res) => res.sendStatus(204));
      app.get('/api/v1/art/images/:id', (req,res) => { read(); res.json({ audience: req.accessData.audience.kind }); });
      return app;
    },
  });
  await request(result).post('/api/v1/art/images/1').expect(204);
  expect(consume).toHaveBeenCalledTimes(1);
  await request(result).get('/api/v1/art/images/1').expect(200, { audience: 'actor' });
  await request(result).get('/api/v1/art/images/1').set('test-revoke', '1').expect(403);
  await request(result).head('/api/v1/art/images/1').expect(403);
  expect(read).toHaveBeenCalledTimes(1);
});

it('never treats a declared but unverified policy as release coverage', async () => {
  const { captureRelease } = await import('#composition/access/releaseInventory.mjs');
  const row = { channel: 'http', surfaceId: 'unattributed-http', operation: 'GET /api/v1/school/learner/x',
    inheritedPolicy: { owner: 'school', action: 'school.participant.read', kind: 'data', scope: 'person' } };
  const result = captureRelease({ build: 'a'.repeat(64), mounted: [row], registrations: { surfaces: [] } });
  expect(result.ready).toBe(false);
  expect(result.missing).toHaveLength(1);
});
