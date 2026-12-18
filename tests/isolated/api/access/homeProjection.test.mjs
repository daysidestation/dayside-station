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
    timeline: { lanes: ids.filter(id => id !== 'light.b').map(entity => ({ id: entity.slice(6), entity, kind: 'occupancy' })) } };
  const history = vi.fn(async () => new Map());
  const getState = vi.fn(async entityId => ({ entityId, state: 'on', attributes: { friendly_name: entityId + ' label' } }));
  const listAllStates = vi.fn(() => { throw Error('unscoped state read'); });
  const entityGateway = new HomeAssistantEntityGateway({}, { gateway: {
    listEntityIds: () => ids, getState, listAllStates,
  } });
  const c = new HomeAutomationContainer({ configRepository: { load: () => config }, entityGateway,
    haGateway: { getState, getHistory: history }, historyGateway: { readHistory: history }, logger: {} });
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
  expect(getState.mock.calls.flat()).toEqual([...ids.slice(0,2), ...ids.slice(0,2)]);
  expect(listAllStates).not.toHaveBeenCalled();
  expect(history.mock.calls.map(([targets]) => targets)).toEqual([ids.slice(0,2), ['light.a']]);
  await get('entities/light.b/history').expect(200);
  expect(getState.mock.calls.flat()).toEqual([...ids.slice(0,2), ...ids.slice(0,2), 'light.b']);
  expect(listAllStates).not.toHaveBeenCalled();
  await get('entities/light.private/history').expect(404);
  expect(history).toHaveBeenCalledTimes(3);
  actorId = 'bob';
  expect((await get('entities').expect(200)).body.entities).toEqual([]);
  householdId = 'other';
  await get('entities').expect(403);
});

import { HomeAssistantAdapter } from '../../../../__capabilities/home-control/server/adapters/homeassistant/HomeAssistantAdapter.mjs';
import { GetHomeEntities } from '../../../../__app_modules/household/home/server/application/home-automation/usecases/GetHomeEntities.mjs';

it('requests room names from the HA provider only for readable entities', async () => {
  const candidateIds = ['light.desk', 'sensor.private_temperature', 'binary_sensor.private_motion'];
  const httpClient = {
    post: vi.fn(async (url, body) => {
      expect(url).toBe('https://ha.test/api/template');
      if (body.template.includes("map(attribute='entity_id')")) return { data: candidateIds };
      return { data: { areas: { office: 'Office' }, assignments: { 'light.desk': 'office' } } };
    }),
    get: vi.fn(async () => ({ data: { entity_id: 'light.desk', state: 'on' } })),
  };
  const gateway = new HomeAssistantAdapter({ baseUrl: 'https://ha.test', token: 'fixture' }, { httpClient });
  const entityGateway = new HomeAssistantEntityGateway({}, { gateway });
  const listing = new GetHomeEntities({ entityGateway, configRepository: { load: () => ({}) }, logger: {} });
  const run = canRead => listing.execute({ access: { canRead, canToggle: () => false } });
  const allowed = await run(id => id === 'light.desk');
  expect(allowed.rooms).toEqual([{ id: 'office', name: 'Office' }]);
  expect(httpClient.get.mock.calls.map(([url]) => url)).toEqual(['https://ha.test/api/states/light.desk']);
  const areaReads = httpClient.post.mock.calls.map(([, body]) => body).filter(body => body.template.includes('area_id('));
  expect(areaReads).toHaveLength(1);
  expect(areaReads[0].variables).toEqual({ entity_ids: ['light.desk'] });
  expect(areaReads[0].template).not.toMatch(/in states|areas\(\)/);
  httpClient.post.mockClear();
  httpClient.get.mockClear();
  expect((await run(() => false)).rooms).toEqual([]);
  expect(httpClient.get).not.toHaveBeenCalled();
  expect(httpClient.post).toHaveBeenCalledTimes(1);
  expect(httpClient.post.mock.calls[0][1].template).not.toContain('area_id(');
});
