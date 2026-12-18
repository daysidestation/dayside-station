import express from 'express';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { homeCommand, createHomeCommandRunner } from '#composition/access/homeAccess.mjs';
import { roomAccess } from '#api/middleware/screenIdentityResolver.mjs';
import { createHomeDashboardRouter } from '../../../../__app_modules/household/home/server/api/home-dashboard.mjs';
import { createHomeAutomationRouter } from '../../../../__app_modules/household/home/server/api/homeAutomation.mjs';
import { policyForHttp } from '#composition/access/routerPolicies.mjs';
import { ToggleDashboardEntity } from '../../../../__app_modules/household/home/server/application/home-automation/usecases/ToggleDashboardEntity.mjs';
import { ActivateDashboardScene } from '../../../../__app_modules/household/home/server/application/home-automation/usecases/ActivateDashboardScene.mjs';

it('separates scene authority from an identically named entity', () => {
  expect(homeCommand('scene', 'den', 'home')).toEqual({ action: 'home.scene.activate',
    resource: { type: 'scene', id: 'den', householdId: 'home' } });
  expect(homeCommand('entity', 'den', 'home').action).toBe('home.control');
  expect(policyForHttp('POST', '/api/v1/home-dashboard/scene/:sceneId').id).toBe('home.scene.activate');
  expect(() => homeCommand('unknown', 'den', 'home')).toThrow();
});

it('authorizes mounted Home effects after whitelist lookup and blocks a scene-only substitution and revoked retry', async () => {
  const config = { rooms: [{ id: 'room', lights: [{ entity: 'light.den' }] }],
    entities: { controllable: ['switch.desk'] }, summary: { scenes: [{ id: 'den' }] } };
  const calls = vi.fn(async () => ({ ok: true }));
  const activateScene = vi.fn(async () => ({ ok: true }));
  let current = true;
  let sceneAllowed = false;
  const haGateway = { callService: calls, activateScene,
    getState: vi.fn(async entityId => {
      return { entityId, state: 'on', attributes: {} };
    }) };
  const runtime = { routes: { enabledFor: () => true, isCurrent: () => current },
    sessionStore: { resolve: () => current },
    accessService: { runAuthorized: async (input, effect) => {
      const allowed = input.action === 'home.control' && input.resource.type === 'entity'
        && input.resource.id === 'light.den' || sceneAllowed && input.action === 'home.scene.activate';
      if (!allowed || !input.revalidate()) throw Object.assign(new Error('forbidden'), { status: 403 });
      return effect();
    } } };
  const identity = { householdId: 'home', actor: { kind: 'account', id: 'alice' },
    membership: { householdId: 'home', accountId: 'alice', active: true }, session: { id: 'sid' } };
  const app = express().set('trust proxy', true);
  app.use('/api/v1', express.json(), (req, _res, next) => { req.householdId = 'home'; req.authIdentity = identity; next(); },
    roomAccess({ scopedAuth: runtime, installationHousehold: 'home' }));
  const operations = {
    getConfig: {}, getState: {}, getHistory: {}, getEntities: {}, getTimeline: {}, getEntityHistory: {},
    toggleEntity: new ToggleDashboardEntity({ configRepository: { load: async () => config }, haGateway, logger: {} }),
    activateScene: new ActivateDashboardScene({ configRepository: { load: async () => config }, haGateway, logger: {} }),
  };
  app.use('/api/v1/home-dashboard', createHomeDashboardRouter({ operations,
    commandFor: req => createHomeCommandRunner(req, runtime, 'home') }));
  app.use((error, _req, res, _next) => res.sendStatus(error.status ?? 500));
  const post = (path, body = {}) => request(app).post('/api/v1/home-dashboard/' + path)
    .set('Origin', 'https://home.test').set('Host', 'home.test').set('X-Forwarded-Proto', 'https').send(body);

  await post('toggle', { entityId: 'light.den', desiredState: 'on' }).expect(200);
  await post('scene/den').expect(403);
  expect(calls).toHaveBeenCalledTimes(1);
  expect(activateScene).not.toHaveBeenCalled();
  sceneAllowed = true;
  await post('scene/den').expect(200);
  expect(activateScene).toHaveBeenCalledTimes(1);
});

it('rechecks session after an in-flight entity lookup and performs no provider effect after revocation', async () => {
  let current = true;
  let resolveStarted;
  let resolveRead;
  const started = new Promise(resolve => { resolveStarted = resolve; });
  const reading = new Promise(resolve => { resolveRead = resolve; });
  const callService = vi.fn();
  const operation = new ToggleDashboardEntity({ configRepository: { load: async () => ({
    entities: { controllable: ['switch.desk'] }, rooms: [],
  }) }, haGateway: { getState: async () => { resolveStarted(); return reading; }, callService }, logger: {} });
  const runtime = { routes: { isCurrent: () => current }, sessionStore: { resolve: () => current },
    accessService: { runAuthorized: async ({ revalidate }, effect) => revalidate() ? effect() : false } };
  const req = { householdId: 'home', authIdentity: { householdId: 'home', actor: { kind: 'account', id: 'alice' }, session: { id: 'sid' } } };
  const runner = createHomeCommandRunner(req, runtime, 'home');
  const result = operation.execute({ entityId: 'switch.desk', desiredState: 'on',
    runHomeCommand: (kind, id, effect) => runner(kind, id, effect) });
  await started;
  current = false;
  resolveRead({ entityId: 'switch.desk', state: 'off', attributes: {} });
  expect(await result).toBe(false);
  expect(callService).not.toHaveBeenCalled();
});

it('guards the Home Assistant generic service and both script route methods by entity', async () => {
  const invoke = vi.fn(async input => ({ result: input }));
  const current = true;
  const identity = { householdId: 'home', actor: { kind: 'account', id: 'alice' }, session: { id: 'sid' } };
  const runtime = { routes: { enabledFor: () => true, isCurrent: () => current },
    sessionStore: { resolve: () => current },
    accessService: { runAuthorized: async (input, effect) => {
      const allowed = input.action === 'home.control' && input.resource.type === 'entity'
        && ['script.den', 'light.den'].includes(input.resource.id) || input.action === 'home.notify'
        && input.resource.type === 'service' && input.resource.id === 'notify.phone';
      if (!allowed) {
        throw Object.assign(new Error('forbidden'), { status: 403 });
      }
      return effect();
    } } };
  const app = express().set('trust proxy', true);
  app.use('/api/v1', express.json(), (req, _res, next) => { req.householdId = 'home'; req.authIdentity = identity; next(); },
    roomAccess({ scopedAuth: runtime, installationHousehold: 'home' }));
  const homeRouter = createHomeAutomationRouter({ homeAutomationService: {},
    callHomeAssistantService: { execute: invoke }, commandFor: req => createHomeCommandRunner(req, runtime, 'home'), logger: {} });
  app.use('/api/v1/home', homeRouter);
  app.use('/api/v1/home-automation', homeRouter);
  app.use((error, _req, res, _next) => res.sendStatus(error.status ?? 500));
  const post = (base, path, body) => request(app).post('/api/v1/' + base + '/' + path).set('Host', 'home.test')
    .set('Origin', 'https://home.test').set('X-Forwarded-Proto', 'https').send(body);
  const get = (base, path) => request(app).get('/api/v1/' + base + '/' + path).set('Host', 'home.test')
    .set('Origin', 'https://home.test').set('X-Forwarded-Proto', 'https');
  const notify = { domain: 'notify', service: 'phone', data: { message: 'hello' } };
  await post('home', 'ha/call', notify).expect(200);
  await post('home-automation', 'ha/call', notify).expect(200);
  await post('home', 'ha/call', { ...notify, service: 'other' }).expect(403);
  await post('home', 'ha/call', { domain: 'light', service: 'turn_on', data: { entity_id: 'light.den' } }).expect(200);
  await post('home', 'ha/call', { domain: 'script', service: 'turn_on', data: { entity_id: ['script.den', 'script.other'] } }).expect(403);
  await post('home', 'ha/call', { domain: 'light', service: 'turn_on', data: { entity_id: 'light.den,light.other' } }).expect(403);
  await post('home', 'ha/call', { domain: 'light', service: 'turn_on', data: { entity_id: 'light.den', area_id: 'all' } }).expect(403);
  await get('home', 'ha/script/den').expect(200);
  await post('home', 'ha/script/den').expect(200);
  await get('home', 'ha/script/den,other').expect(403);
  expect(invoke).toHaveBeenCalledTimes(5);
});
