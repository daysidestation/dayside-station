import express from 'express';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { MembershipDirectory } from '#apps/auth/MembershipDirectory.mjs';
import { permissionGate } from '#api/middleware/permissionGate.mjs';
import { createJudge } from '#composition/access/accessWarningMode.mjs';
import { inheritHttp } from '#composition/access/inheritedHttp.mjs';
import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';
import { mountAgentHttp } from '../../../../__capabilities/agent-runtime/server/api/mountAgentHttp.mjs';
import { satelliteBearerAuth } from '../../../../__capabilities/agent-runtime/server/api/middlewares/satelliteBearerAuth.mjs';
import { createHealthCoachAdminRouter } from '../../../../__app_modules/wellness/health/server/api/routers/health-coach-admin.mjs';

async function fixture() {
  const catalog = createFoundationActionCatalog();
  const member = { householdId: 'home', personId: 'p', storageKey: 'player', accountId: 'a', ageClass: 'adult', roles: ['admin'], active: true };
  const directory = new MembershipDirectory({ memberships: { read: () => ({ members: [member] }) } });
  const grants = ['agents.echo.run.write', 'health-coach.read'].map(action => ({
    id: action, action, scope: 'self', effect: 'allow', grantee: { kind: 'account', id: 'a' },
  }));
  const satellite = { id: 'panel' };
  const satelliteRegistry = { householdId: 'home', findByToken: vi.fn(async token => token === 'valid' ? satellite : null) };
  const logger = { warn: vi.fn(), info: vi.fn(), error: vi.fn() };
  const orchestrator = { run: vi.fn(async () => ({ output: 'ok' })) };
  const runtime = {
    catalog, directory, routes: { enabledFor: req => req.householdId === 'home', isCurrent: () => true },
    sessionStore: { resolve: () => true },
    accessService: new AccessService({ audit: () => 'fixture-receipt', catalog, memberships: directory, clock: () => 1,
      policies: { read: () => ({ householdId: 'home', revision: 1, grants }) } }),
  };
  const { result } = await captureExpressAssembly({
    Router: express.Router, catalog, policyRuntime: () => ({ runtime, primary: 'home', enforce: true }),
    assemble() {
      const app = express();
      app.use(express.json());
      mountAgentHttp(app, { agentId: 'concierge', mountPath: '/v1', wireFormat: 'openai-chat-completions',
        orchestrator, logger, authMiddleware: [satelliteBearerAuth({ satelliteRegistry, logger })] });
      app.use('/api/v1', (req, _res, next) => {
        req.householdId = 'home';
        req.authIdentity = { membership: member, householdId: 'home', actor: { kind: 'account', id: 'a' },
          session: { id: 's' }, evidence: [{ kind: 'session', ref: 's', expiresAt: 100 }] };
        next();
      }, permissionGate({ requireAdmission: true, appRoutes: { agents: ['agents/*'], admin: ['admin/*'] },
        inheritedAdmission: (...args) => runtime.inheritedAdmission(...args) }));
      mountAgentHttp(app, { agentId: 'echo', mountPath: '/api/v1/agents', wireFormat: 'native', orchestrator, logger });
      app.use('/api/v1/admin/health-coach', createHealthCoachAdminRouter({ isKnownUser: () => true,
        workspaceRepository: { readAdminConfigDocument: () => ({ found: true, value: {} }), saveAdminConfigDocument() {} } }));
      return app;
    },
  });
  return { app: request(result), member, orchestrator, satelliteRegistry, logger };
}

it.each(['run', 'run-stream', 'run-background'])('in Warn an unsigned magazine %s request names the permission and needs sign-in', async name => {
  const runtime = { catalog: createFoundationActionCatalog(), primary: 'home', identityFor: () => null, routes: { enabledFor: () => true } };
  const rules = inheritHttp({ runtime, primary: 'home', enforce: true }, []);
  const judge = createJudge({ runtime, rules, appRoutes: {} });
  const path = '/api/v1/agents/paged-media-toc/' + name;
  const layer = {};
  const row = rules.classify('POST', path, layer, false);
  const req = { method: 'POST', path, originalUrl: path, headers: {}, get: () => undefined, body: { input: 'index' } };
  expect(await judge({ layer, row, req, params: {} })).toMatchObject({
    route: 'POST ' + path, permission: 'agents.paged-media-toc.' + name + '.write', effect: 'refuse', reason: 'sign_in_required',
  });
  expect(req.body).toEqual({ input: 'index' });
});

it('requires a matching explicit owner, isolates threads and rejects injected tool context', async () => {
  const { app, orchestrator } = await fixture();
  const path = '/api/v1/agents/echo/run';
  await app.post(path).send({ input: 'a', context: { userId: 'player' }, threadId: 'mine' }).expect(200);
  for (const context of [{}, { userId: 'default' }, { userId: 'other' }, { userId: 'player', ownerId: 'other' }]) {
    await app.post(path).send({ input: 'a', context }).expect(403);
  }
  expect(orchestrator.run).toHaveBeenCalledTimes(1);
  expect(orchestrator.run.mock.calls[0][2].threadId).toBe(JSON.stringify(['home', 'echo', 'p', 'mine']));
});

it('binds health coach administration to a current adult and their own storage key', async () => {
  const { app, member } = await fixture();
  const path = user => '/api/v1/admin/health-coach/members/' + user + '/config/goals';
  await app.get(path('player')).expect(200);
  await app.get(path('other')).expect(403);
  member.roles = ['member'];
  await app.get(path('player')).expect(403);
});

it('rechecks satellite proof at dispatch and logs no token prefix', async () => {
  const { app, satelliteRegistry, orchestrator, logger } = await fixture();
  await app.get('/v1/models').set('Authorization', 'Bearer secret-never-log').expect(401);
  expect(JSON.stringify(logger.warn.mock.calls)).not.toContain('secret');
  await app.get('/v1/models').set('Authorization', 'Bearer valid').expect(200);
  await app.post('/v1/chat/completions').set('Authorization', 'Bearer valid').send({
    messages: [{ role: 'user', content: 'ok' }], conversation_id: 'shared',
  }).expect(200);
  expect(orchestrator.run.mock.calls[0][2]).toMatchObject({ userId: 'satellite:panel', conversationId: '["panel","shared"]' });
  satelliteRegistry.householdId = 'foreign';
  await app.get('/v1/models').set('Authorization', 'Bearer valid').expect(403);
  satelliteRegistry.householdId = 'home';
  satelliteRegistry.findByToken.mockResolvedValueOnce({ id: 'old' }).mockResolvedValueOnce(null);
  await app.get('/v1/models').set('Authorization', 'Bearer valid').expect(403);
});
