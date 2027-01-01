import express from 'express';
import request from 'supertest';
import { expect, it } from 'vitest';
import { ActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { MembershipDirectory } from '#apps/auth/MembershipDirectory.mjs';
import { EntropyService } from '#apps/entropy/services/EntropyService.mjs';
import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';
import { validateApiPayload } from '#composition/access/openApiValidation.mjs';
import { errorHandlerMiddleware } from '#system/http/middleware/index.mjs';
import { verifyRegisteredOwnerContract } from '../../../tests/_lib/api-contract/verifyOwnerContract.mjs';
import { createHomeAutomationRouter } from './server/api/homeAutomation.mjs';
import { createHomeDashboardRouter } from './server/api/home-dashboard.mjs';
import { LegacyHomeAutomationService } from './server/application/home-automation/LegacyHomeAutomationService.mjs';
import { HomeStateService } from './server/application/home-automation/HomeStateService.mjs';
import { HomeAutomationContainer } from './server/application/home-automation/HomeAutomationContainer.mjs';
import { EventAggregationService } from './server/application/EventAggregationService.mjs';
import { CallHomeAssistantService } from '../../../__capabilities/home-control/server/application/CallHomeAssistantService.mjs';
import { ReadHomeAssistantEntity } from '../../../__capabilities/home-control/server/application/ReadHomeAssistantEntity.mjs';

const owner = '__app_modules/household/home';
const now = Date.parse('2026-11-25T20:00:00Z');
const clock = () => now;
const logger = { info() {}, warn() {}, debug() {}, error() {} };

async function fixture() {
  const catalog = new ActionCatalog([]);
  const members = ['member', 'other', 'admin'].map(id => ({ householdId: 'home', personId: id, storageKey: id, accountId: id,
    active: true, ageClass: 'adult', roles: [id === 'admin' ? 'admin' : 'member'] }));
  const directory = new MembershipDirectory({ memberships: { read: () => ({ members }) } });
  const grants = [];
  const state = { actor: 'member', current: true, household: 'home' };
  const runtime = { catalog, directory, routes: { enabledFor: () => true, isCurrent: () => state.current },
    sessionStore: { resolve: () => state.current }, accessService: new AccessService({ catalog, memberships: directory,
      clock: () => 1, audit: () => true, policies: { read: () => ({ householdId: 'home', revision: 1, grants }) } }) };
  const effects = [];
  const readSubjects = [];
  let volume = { volume: 70, muted: false };
  const tv = action => async (location = 'living-room') => {
    effects.push({ action, location });
    return { ok: true, location, action, previousState: 'off', currentState: 'on', elapsedMs: 1 };
  };
  const remoteExecGateway = {
    isConfigured: () => true,
    setVolume: async level => { effects.push({ volume: level }); return { ok: true, command: 'fixture-volume', output: '' }; },
    setAudioDevice: async device => { effects.push({ audio: device }); return { ok: true, command: 'fixture-audio', output: '' }; },
    execute: async command => { effects.push({ command }); return { ok: true, command, output: 'fixture' }; },
  };
  const homeStateService = new HomeStateService({ remoteExecGateway, repository: {
    loadVolumeState: () => volume, saveVolumeState: next => { volume = next; },
    loadKeyboardBindings: () => [{ folder: 'fixture', key: 'A', label: 'Launch', function: 'launch', params: { content: 'fixture' }, secondary: false }],
  }, weatherRepository: { load: () => ({ now: new Date(now).toISOString(), unix: now / 1000, current: { temp: 72, time: new Date(now).toISOString() }, hourly: [] }) } });
  const homeAutomationService = new LegacyHomeAutomationService({ homeStateService, remoteExecGateway,
    tvGateway: { turnOn: tv('on'), turnOff: tv('off'), toggle: tv('toggle'), getLocations: () => ['living-room', 'office'] },
    gallerySource: { search: async () => { effects.push({ gallery: 'search' }); return { items: [{ id: 'fixture-photo' }] }; },
      getViewable: async id => ({ id, imageUrl: '/api/v1/proxy/immich/fixture', metadata: {} }) },
    artSource: { collectionAssetIds: async () => ['fixture-photo'] }, random: () => 0, clock, logger });
  const events = new EventAggregationService({ eventRepository: {
    defaultUsername: () => 'other',
    loadUpcomingEvents: username => {
      readSubjects.push(username);
      return [{ id: 'task', type: 'todoist', start: null, end: null, summary: username + ' task', description: null,
        domain: 'app.todoist.com', location: null, url: null, allday: false, status: null },
      { id: 'event', type: 'calendar', start: '2030-01-01T16:00:00Z', end: null, summary: username + ' event', description: null,
        domain: 'fixture', location: null, url: null, allday: false, status: null }];
    },
  }, logger });
  const entropy = new EntropyService({ logger, configProjection: { sources: () => ({
    ordinary: { name: 'Ordinary source', metric: 'count', thresholds: { green: 3, yellow: 14 } },
    weighted: { name: 'Weighted source', metric: 'count', thresholds: { green: 3, yellow: 14 }, weight: 2 },
  }) }, entropyReader: { readMetricCount: async (_username, dataset) => ({
    count: dataset === 'ordinary' ? 2 : 5, lastUpdated: '2026-11-25T20:00:00.000Z',
  }) } });
  const cfg = { summary: { scenes: [{ id: 'scene.fixture', label: 'Fixture', icon: 'home' }],
    temp_chart: { title: 'Temperature', hours: 24, series: [{ entity: 'sensor.temperature', label: 'Room', color: '#aaaaaa' }] } },
    rooms: [{ id: 'den', label: 'Den', lights: [{ entity: 'light.den', label: 'Lamp' }], climate: { temp: 'sensor.temperature' } }],
    timeline: { lanes: [{ id: 'door', kind: 'events', entity: 'binary_sensor.door', camera: 'fixture-cam' }] } };
  const readings = [
    { entityId: 'light.den', state: 'on', name: 'Lamp', deviceClass: null, unit: null, lastChanged: new Date(now).toISOString(), detail: {} },
    { entityId: 'sensor.temperature', state: '72', name: 'Temperature', deviceClass: 'temperature', unit: '°F', lastChanged: null, detail: {} },
  ];
  const haGateway = {
    getState: async entityId => readings.find(r => r.entityId === entityId) ?? null,
    getStates: async ids => new Map(readings.filter(r => ids.includes(r.entityId)).map(r => [r.entityId, r])),
    getHistory: async () => new Map([['sensor.temperature', [{ t: new Date(now - 60000).toISOString(), v: 72 }, { t: new Date(now).toISOString(), v: 'unavailable' }]]]),
    callService: async (domain, service, data) => { effects.push({ domain, service, data }); return { ok: true, data: [] }; },
    activateScene: async sceneId => { effects.push({ sceneId }); return { ok: true, data: [] }; },
  };
  const capture = await captureExpressAssembly({ Router: express.Router, catalog,
    policyRuntime: () => ({ runtime, primary: 'home', enforce: true }),
    assemble() {
      const app = express();
      app.use(express.json(), (req, _res, next) => {
        const member = members.find(m => m.accountId === state.actor);
        req.householdId = state.household;
        if (member) {
          req.user = { sub: member.personId, hid: member.householdId };
          req.authIdentity = { householdId: member.householdId, membership: member, actor: { kind: 'account', id: member.accountId },
            session: { id: 'session' }, evidence: [{ kind: 'session', ref: 'session', expiresAt: 100 }] };
        }
        next();
      });
      const router = createHomeAutomationRouter({ homeAutomationService, eventAggregationService: events,
        getEntropyReport: key => entropy.getReport(key),
        callHomeAssistantService: new CallHomeAssistantService({ haGateway, logger }),
        readHomeAssistantEntity: new ReadHomeAssistantEntity({ haGateway }), logger });
      app.use('/api/v1/home', router);
      app.use('/api/v1/home-automation', router);
      const container = new HomeAutomationContainer({ configRepository: { load: async () => cfg }, haGateway,
        entityGateway: { listReadings: async () => readings, listRooms: async () => ({ rooms: [{ id: 'den', name: 'Den' }], assignments: { 'light.den': 'den' } }) },
        historyGateway: { readHistory: async () => new Map([['binary_sensor.door', [{ t: now - 1000, v: 'on' }]], ['light.den', [{ t: now - 60000, v: 'on' }]], ['sensor.temperature', [{ t: now - 60000, v: 72 }]]]) },
        clock, logger });
      app.use('/api/v1/home-dashboard', createHomeDashboardRouter({ operations: {
        getConfig: container.getDashboardConfig(), getState: container.getDashboardState(), getHistory: container.getDashboardHistory(),
        toggleEntity: container.toggleDashboardEntity(), activateScene: container.activateDashboardScene(),
        getEntities: container.getHomeEntities(), getTimeline: container.getHomeTimeline(), getEntityHistory: container.getEntityHistory(),
      } }));
      app.use(errorHandlerMiddleware());
      return app;
    },
  });
  for (const action of catalog.inventory().actions) for (const member of members) {
    grants.push({ id: action.id + member.accountId, action: action.id, effect: 'allow',
      scope: action.scope === 'person' ? 'self' : 'household', grantee: { kind: 'account', id: member.accountId } });
  }
  const compiled = verifyRegisteredOwnerContract({ catalog, capture, owner, owned: row => row.sourceOwner === owner, count: 80 });
  expect(compiled.permissions).toHaveLength(4);
  expect(compiled.permissions.every(p => p.defaultRoles.length === 0)).toBe(true);
  const call = request(capture.result);
  const invoke = async (method, path, route = path.split('?')[0], body, status = 200) => {
    const req = call[method](path);
    if (body !== undefined) req.send(body);
    const res = await req.expect(status);
    const document = compiled.openApi;
    const op = document.paths[route][method];
    if (body !== undefined && status === 200) {
      const schema = op.requestBody.content['application/json'].schema;
      expect(validateApiPayload(schema, body, document)).toEqual([]);
      expect(validateApiPayload(schema, false, document)).not.toEqual([]);
    }
    if (method === 'head') {
      expect(op.responses[status].content).toBeUndefined();
      expect(res.text ?? '').toBe('');
    }
    else if (res.type === 'text/html') {
      const media = op.responses[status].content['text/html'];
      expect(validateApiPayload(media.schema, res.text, document)).toEqual([]);
      expect(validateApiPayload(media.schema, false, document)).not.toEqual([]);
      expect(res.text).toEqual(media.examples.sample.value);
    } else if (res.type === 'application/json') {
      const schema = op.responses[status].content['application/json'].schema;
      expect(validateApiPayload(schema, res.body, document), method + ' ' + path).toEqual([]);
      expect(validateApiPayload(schema, false, document)).not.toEqual([]);
    }
    return res.body;
  };
  return { call, invoke, state, effects, readSubjects, grants, compiled, homeAutomationService, volume: () => volume };
}

it('retains alias control effects for both GET and HEAD and protects personal feeds and gallery effects', async () => {
  const f = await fixture();
  for (const prefix of ['/api/v1/home', '/api/v1/home-automation']) {
    for (const [path, template] of [['/tv/on', '/tv/{state}'], ['/office_tv/on', '/office_tv/{state}'], ['/vol/50', '/vol/{level}'],
      ['/volume/60', '/volume/{level}'], ['/audio/fixture', '/audio/{device}'], ['/ha/script/fixture', '/ha/script/{scriptId}']]) {
      const before = f.effects.length;
      await f.invoke('get', prefix + path, prefix + template);
      await f.invoke('head', prefix + path, prefix + template);
      expect(f.effects.length).toBeGreaterThan(before + 1);
    }
    await f.invoke('post', prefix + '/cmd', prefix + '/cmd', { cmd: 'fixture-command' });
    await f.invoke('post', prefix + '/ha/call', prefix + '/ha/call', { domain: 'light', service: 'turn_on', data: { entity_id: 'light.den' } });
    await f.invoke('post', prefix + '/ha/script/fixture', prefix + '/ha/script/{scriptId}');
    for (const [path, template] of [['/keyboard/fixture', '/keyboard/{keyboard_id}'], ['/events', '/events'], ['/calendar', '/calendar'],
      ['/todos', '/todos'], ['/weather', '/weather'], ['/status', '/status'], ['/entropy', '/entropy'], ['/ha/state/light.den', '/ha/state/{entityId}']]) {
      await f.invoke('get', prefix + path, prefix + template);
      await f.invoke('head', prefix + path, prefix + template);
    }
    for (const method of ['get', 'head']) {
      await f.invoke(method, prefix + '/keyboard', prefix + '/keyboard', undefined, 404);
      const nested = f.compiled.openApi.paths[prefix + '/keyboard/{keyboard_id}'][method];
      const empty = f.compiled.openApi.paths[prefix + '/keyboard'][method];
      expect(empty.operationId).not.toBe(nested.operationId);
      expect(empty['x-dayside-iam'].registeredOperationId).toBe(nested.operationId);
      expect(empty.parameters ?? []).not.toContainEqual(expect.objectContaining({ name: 'keyboard_id' }));
    }
    const subjectsBefore = f.readSubjects.length;
    await f.call.get(prefix + '/events?userId=other').expect(403);
    await f.call.head(prefix + '/calendar?userId=other').expect(403);
    expect(f.readSubjects.length).toBe(subjectsBefore);
    await f.call.get(prefix + '/photo').expect(403);
  }
  expect(f.readSubjects.every(subject => subject === 'member')).toBe(true);
  expect(f.homeAutomationService.photoCache.size).toBe(0);
  f.state.actor = 'admin';
  await f.invoke('get', '/api/v1/home/photo?hold_key=fixture', '/api/v1/home/photo');
  const cached = f.effects.length;
  await f.invoke('head', '/api/v1/home-automation/photo?hold_key=fixture', '/api/v1/home-automation/photo');
  expect(f.effects.length).toBe(cached);
  expect(f.homeAutomationService.photoCache.size).toBe(1);
  const before = { effects: f.effects.length, volume: structuredClone(f.volume()) };
  f.state.current = false;
  await f.call.head('/api/v1/home/vol/90').expect(403);
  await f.call.post('/api/v1/home-automation/cmd').send({ cmd: 'fixture-denied' }).expect(403);
  expect({ effects: f.effects.length, volume: f.volume() }).toEqual(before);
  f.state.current = true;
  f.state.actor = null;
  await f.call.get('/api/v1/home/tv/on').expect(401);
  expect(f.effects.length).toBe(before.effects);
});

it('uses real dashboard catalog, history and control use cases within mounted IAM guards', async () => {
  const f = await fixture();
  const root = '/api/v1/home-dashboard';
  for (const [path, template] of [['/config', '/config'], ['/state', '/state'], ['/history', '/history'],
    ['/entities', '/entities'], ['/timeline?range=today', '/timeline'], ['/entities/light.den/history', '/entities/{entityId}/history'],
    ['/entities/sensor.temperature/history', '/entities/{entityId}/history'], ['/entities/binary_sensor.door/history', '/entities/{entityId}/history']]) {
    await f.invoke('get', root + path, root + template);
    await f.invoke('head', root + path, root + template);
  }
  const chart = await f.invoke('get', root + '/history');
  expect(chart.tempChart.series[0].points).toEqual([{ t: new Date(now - 60000).toISOString(), v: 72 }, { t: new Date(now).toISOString(), v: 'unavailable' }]);
  const pointSchema = f.compiled.openApi.components.schemas.HomeDashboardChartPoint;
  expect(validateApiPayload(pointSchema, { t: now, v: 72 }, f.compiled.openApi)).not.toEqual([]);
  await f.invoke('post', root + '/toggle', root + '/toggle', { entityId: 'light.den', desiredState: 'off' });
  await f.invoke('post', root + '/scene/scene.fixture', root + '/scene/{sceneId}');
  const before = structuredClone(f.effects);
  await f.invoke('post', root + '/toggle', root + '/toggle', { entityId: 'light.unknown', desiredState: 'on' }, 403);
  await f.invoke('post', root + '/scene/scene.unknown', root + '/scene/{sceneId}', undefined, 403);
  await f.invoke('get', root + '/timeline?range=month', root + '/timeline', undefined, 400);
  await f.invoke('get', root + '/entities/light.unknown/history', root + '/entities/{entityId}/history', undefined, 404);
  expect(f.effects).toEqual(before);
  const [grant] = f.grants.splice(f.grants.findIndex(g => g.id === 'home.controlmember'), 1);
  await f.call.post(root + '/toggle').send({ entityId: 'light.den', desiredState: 'on' }).expect(403);
  f.grants.push(grant);
  expect(f.effects).toEqual(before);
});

it('returns the real entropy report with optional configured weights', async () => {
  const f = await fixture();
  for (const prefix of ['/api/v1/home', '/api/v1/home-automation']) {
    const report = await f.invoke('get', prefix + '/entropy');
    expect(report.items).toEqual([
      { id: 'ordinary', source: 'ordinary', name: 'Ordinary source', icon: '', status: 'green', value: 2, label: '2', lastUpdate: '2026-11-25T20:00:00.000Z', url: null, weight: null },
      { id: 'weighted', source: 'weighted', name: 'Weighted source', icon: '', status: 'yellow', value: 5, label: '5', lastUpdate: '2026-11-25T20:00:00.000Z', url: null, weight: 2 },
    ]);
    expect(report.summary).toEqual({ green: 1, yellow: 1, red: 0 });
    const media = f.compiled.openApi.paths[prefix + '/entropy'].get.responses['200'].content['application/json'];
    expect(report).toEqual(media.examples.populated.value);
    const schema = media.schema;
    expect(validateApiPayload(schema, { ...report, items: [{ ...report.items[0], weight: 'invalid' }] }, f.compiled.openApi)).not.toEqual([]);
  }
});

it('falls through on invalid TV states for both aliases and both methods without invoking control', async () => {
  const f = await fixture();
  const before = structuredClone(f.effects);
  for (const prefix of ['/api/v1/home', '/api/v1/home-automation']) {
    for (const control of ['/tv/', '/office_tv/']) {
      const path = prefix + control + 'invalid';
      const route = prefix + control + '{state}';
      await f.invoke('get', path, route, undefined, 404);
      await f.invoke('head', path, route, undefined, 404);
    }
  }
  expect(f.effects).toEqual(before);
});

it('takes remote commands only from the body on both aliases', async () => {
  const f = await fixture();
  for (const prefix of ['/api/v1/home', '/api/v1/home-automation']) {
    const path = prefix + '/cmd';
    const before = f.effects.length;
    await f.invoke('post', path + '?cmd=ignored', path, undefined, 400);
    await f.invoke('post', path, path, { cmd: ['invalid'] }, 400);
    await f.invoke('post', path + '?cmd=ignored', path, { cmd: 'fixture-body' });
    expect(f.effects.slice(before)).toEqual([{ command: 'fixture-body' }]);
    const operation = f.compiled.openApi.paths[path].post;
    expect(operation.requestBody.required).toBe(true);
    expect(operation.parameters ?? []).toEqual([]);
  }
});
