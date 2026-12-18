import { it, expect } from 'vitest';
import { visibleEntities } from '#composition/access/homeAccess.mjs';

it('removes hidden sources before aggregation', async () => {
  const rows = ['a','b','private'].map(entityId => ({ entityId }));
  expect(await visibleEntities(rows, async id => id !== 'private')).toEqual(rows.slice(0,2));
  expect(await visibleEntities(rows, async () => false)).toEqual([]);
});

import express from 'express';
import request from 'supertest';
import { vi } from 'vitest';
import { createHomeProjection } from '#composition/access/homeAccess.mjs';
import { roomAccess } from '#api/middleware/screenIdentityResolver.mjs';
import { createHomeDashboardRouter } from '../../../../__app_modules/household/home/server/api/home-dashboard.mjs';
import { HomeAutomationContainer } from '../../../../__app_modules/household/home/server/application/home-automation/HomeAutomationContainer.mjs';
import { HomeAssistantEntityGateway } from '../../../../__app_modules/household/home/server/adapters/HomeAssistantEntityGateway.mjs';

it('projects every dashboard path before summaries and history reads, for the current account', async () => {
  const ids = ['light.a', 'light.b', 'light.private'];
  const lights = ids.map(entity => ({ entity, label: entity + ' label' }));
  const config = { rooms: [{ id: 'hall', lights }], summary: { temp_chart: { hours: 1, series: lights } },
    timeline: { lanes: ids.map(entity => ({ id: entity.slice(6), entity, kind: 'occupancy' })) } };
  const history = vi.fn(async () => new Map());
  const getStates = vi.fn(async () => new Map());
  const entityGateway = new HomeAssistantEntityGateway({}, { gateway: {
    listAllStates: () => ids.map(entity_id => ({ entity_id, state: 'on', attributes: { friendly_name: entity_id + ' label' } })),
  } });
  const c = new HomeAutomationContainer({ configRepository: { load: () => config }, entityGateway,
    haGateway: { getStates, getHistory: history }, historyGateway: { readHistory: history }, logger: {} });
  const runtime = { routes: { enabledFor: () => true, isCurrent: () => true }, sessionStore: { resolve: () => ({}) },
    accessService: {
      runAuthorized: async (input, effect) => { expect(input.action).toBe('home.read'); return effect(); },
      authorize: async (ctx, action, { type, id, householdId }) => {
        expect(householdId).toBe('home');
        const read = action === 'home.entity.read' && type === 'entity' && ids.slice(0,2).includes(id);
        const toggle = action === 'home.control' && ['home', 'light.a'].includes(id);
        return { effect: ctx.actor.id === 'alice' && (read || toggle) ? 'allow' : 'deny' };
      },
    } };
  let actorId = 'alice';
  let householdId = 'home';
  const app = express();
  app.use('/api/v1', (req, _, next) => {
    req.householdId = householdId;
    req.authIdentity = { householdId, actor: { kind: 'account', id: actorId }, session: { id: 'sid' } };
    next();
  }, roomAccess({ scopedAuth: runtime, installationHousehold: 'home' }));
  app.use('/api/v1/home-dashboard', createHomeDashboardRouter({ projectionFor: req => createHomeProjection(req, runtime, 'home'),
    operations: { getConfig: c.getDashboardConfig(), getState: c.getDashboardState(), getHistory: c.getDashboardHistory(),
      getEntities: c.getHomeEntities(), getTimeline: c.getHomeTimeline(), getEntityHistory: c.getEntityHistory(),
      toggleEntity: c.toggleDashboardEntity(), activateScene: c.activateDashboardScene() } }));
  app.use((err, req, res, next) => res.sendStatus(err.code === 'HOME_ENTITY_NOT_FOUND' ? 404 : 500));
  const get = path => request(app).get('/api/v1/home-dashboard/' + path);
  const { body } = await get('entities').expect(200);
  expect(body.summary.on).toEqual(ids.slice(0,2));
  expect(body.entities.map(e => [e.id, e.controllable])).toEqual([['light.a', true], ['light.b', false]]);
  expect(JSON.stringify(body)).not.toContain('private');
  for (const path of ['config', 'state', 'history', 'timeline']) {
    const response = await get(path).expect(200);
    expect(response.text).toContain(path === 'history' ? 'light.a label' : 'light.a');
    expect(response.text).not.toContain('private');
  }
  expect(getStates.mock.calls[0][0]).toEqual(ids.slice(0,2));
  expect(history.mock.calls.map(([targets]) => targets)).toEqual([ids.slice(0,2), ids.slice(0,2)]);
  await get('entities/light.private/history').expect(404);
  expect(history).toHaveBeenCalledTimes(2);
  actorId = 'bob';
  expect((await get('entities').expect(200)).body.entities).toEqual([]);
  householdId = 'other';
  await get('entities').expect(403);
});
