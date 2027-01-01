import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { ActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';
import { createPairAhead } from '#composition/access/pairAhead.mjs';
import { observeOutcome } from '../../tests/_lib/api-contract/observeOutcome.mjs';
import { routerFixture } from '../../tests/_lib/api-contract/routerFixture.mjs';
import { gatheringAsHome } from '../../tests/_lib/gatheringAsHome.mjs';
import { createGatheringsModule } from './server/composition.mjs';
import { ActivityRefusal, gatheringActivity } from './server/public.mjs';

const root = '/api/v1/gatherings';
const logger = { info() {}, warn() {}, error() {} };

/** A game no app has: whoever plays adds one. */
function counting() {
  let tell, count = 0;
  return gatheringActivity({
    kind: 'counting', parts: [{ id: 'player', capacity: 1, leads: false, watches: false }],
    open: ({ activityId }) => activityId, view: ({ part }) => ({ count, screen: part && { open: 'count' } }),
    act({ ref, action }) { if (action.type !== 'add') throw new ActivityRefusal('unknown_action', 'Only adding'); count += 1; tell({ ref, input: true }); },
    assign() {}, pause() {}, resume() {}, close() {}, release() {}, save: () => null, onChange(listener) { tell = listener; },
  });
}

function module({ fromHome = () => true, publish = vi.fn(), directory = mkdtempSync(path.join(tmpdir(), 'gatherings-')), ...rest } = {}) {
  let next = 0;
  return { publish, ...createGatheringsModule({ activities: [counting()], directory: () => directory, publish, scheduleEvery: () => () => {},
    fromHome, now: Date.now, newId: () => `n${next += 1}`, logger, ...rest }) };
}

const coming = { attendee: { person: 'alex', name: 'Alex' }, screen: { id: 'page-1' } };
const api = (method, route) => method.toUpperCase() + ' ' + root + route;

it('asks for the grant on every route', async () => {
  let gatherings;
  const { as, grant, valid, compiled } = await routerFixture({ owner: '__capabilities/gathering', count: 14, owned: () => true,
    mount: app => { gatherings = module(); app.use(root, gatherings.router); } });
  const service = gatheringAsHome(gatherings.service);
  const { gathering: { id }, visit } = await service.start(coming);
  const activityId = (await service.openActivity(id, { visit, kind: 'counting' })).activity.id;
  const one = '/:id/activities/:activityId';
  const calls = [
    ['get', '/open'], ['head', '/open'], ['get', '/:id'], ['head', '/:id'],
    ['post', '', coming], ['post', '/:id/join', { attendee: { name: 'Robin' }, screen: { id: 'page-2' } }], ['post', '/:id/seen', { visit, input: true, ready: true }],
    ['post', '/:id/activities', { visit, kind: 'counting' }], ['post', one + '/resume', { visit }], ['post', one + '/part', { visit, part: 'player' }],
    ['post', one + '/act', { visit, action: { type: 'add' } }], ['post', one + '/pause', { visit }], ['post', one + '/close', { visit }], ['post', '/:id/end', { visit }],
  ];
  const send = (account, [method, route, body]) => {
    const call = as(account)[method](root + route.replace(':id', id).replace(':activityId', activityId));
    return body ? call.send(body) : call.query({ visit });
  };
  const observe = ([method, route], scenario, response) =>
    observeOutcome(compiled.operations.find(row => row.operation === api(method, route)).operationId, scenario, response);
  const before = service.viewFor(id, visit);
  for (const call of calls) {
    expect(observe(call, 'invalid-context', await send(null, call)).status, 'signed out ' + call[1]).toBe(401);
    expect(observe(call, 'denied', await send('member', call)).status, 'no grant ' + call[1]).toBe(403);
  }
  expect(service.viewFor(id, visit)).toEqual(before);
  grant('gatherings.read');
  grant('gatherings.write');
  for (const call of calls) {
    const response = observe(call, 'positive', await send('member', call));
    expect(response.status, call[1] + JSON.stringify(response.body)).toBe(200);
    if (call[0] !== 'head') valid(call[0], root + call[1].replace(/:(\w+)/g, '{$1}'), response);
  }
  // What a gathering refuses is a bad request, a missing thing or a conflict, as declared.
  const refused = async (status, method, route, body) => {
    const response = await as('member')[method](root + route.replace(':id', id)).send(body);
    expect([response.status, response.body.error], route).toEqual(status);
    valid(method, root + route.replace(/:(\w+)/g, '{$1}'), response);
  };
  await refused([404, 'no_such_gathering'], 'get', '/:id');
  await refused([404, 'no_such_gathering'], 'post', '/:id/end', { visit });
  await refused([400, 'screen_required'], 'post', '', {});
});

/** The routes without accounts, where the request itself says how it came in. */
const plain = options => {
  const gatherings = module({ fromHome: req => req.get('X-Came-In') !== 'outside', ...options });
  const app = express();
  app.use(express.json());
  app.use(root, gatherings.router);
  return { ...gatherings, post: (route, body, came = 'home') => request(app).post(root + route).set('X-Came-In', came).send(body), get: (route, came = 'home') => request(app).get(root + route).set('X-Came-In', came) };
};

it('a request cannot choose where an attendee is from', async () => {
  const { post, get } = plain();
  const { body: { gathering: { id, ...view }, visit } } = await post('', { ...coming, attendee: { ...coming.attendee, from: 'outside' } });
  expect(JSON.stringify(view)).not.toContain('"from"');
  expect((await post(`/${id}/activities`, { visit, kind: 'counting' })).status).toBe(200);
  const far = await post(`/${id}/join`, { attendee: { name: 'Sam', from: 'home' }, screen: { id: 'far' } }, 'outside');
  expect(far.status).toBe(200);
  // The same person, a home page's handle, and a body that says otherwise: the way in decides.
  const claimed = await post(`/${id}/join`, { ...coming, from: 'home' }, 'outside');
  expect([claimed.status, claimed.body.error]).toEqual([409, 'already_here']);
  const borrowed = await post(`/${id}/end`, { visit, from: 'home' }, 'outside');
  expect([borrowed.status, borrowed.body.error]).toEqual([404, 'no_such_visit']);
  expect((await get(`/${id}?visit=${visit}`, 'outside')).status).toBe(404);
  const begun = await post('', { attendee: { name: 'Sam' }, screen: { id: 'far' } }, 'outside');
  expect([begun.status, begun.body.error]).toEqual([409, 'ask_somebody_at_home']);
  const refused = await post(`/${id}/end`, { visit: far.body.visit }, 'outside');
  expect([refused.status, refused.body.error]).toEqual([409, 'ask_somebody_at_home']);
  const nobody = await post(`/${id}/join`, { screen: { id: 'far-2' } }, 'outside');
  expect([nobody.status, nobody.body.error]).toEqual([400, 'name_required']);
});

it.each([['Off', null], ['on Warn', { runtime: { catalog: new ActionCatalog([]) }, primary: 'home', enforce: false }]])('an anonymous home screen works with Access %s', async (_mode, policy) => {
  const { result } = await captureExpressAssembly({ Router: express.Router, catalog: () => policy?.runtime.catalog, policyRuntime: () => policy,
    assemble() {
      const app = express();
      app.use(express.json(), (req, _res, next) => { req.householdId = 'home'; next(); });
      app.use(root, createPairAhead({ dataService: { household: { resolvePath: file => file } }, householdId: 'home', clock: Date.now, logger, fromHome: () => true }).home(),
        module({ fromHome: req => req.openAtHome === true }).router);
      return app;
    } });
  const post = async (route, body) => {
    const response = await request(result).post(root + route).send(body);
    expect(response.status, route + JSON.stringify(response.body)).toBe(200);
    return response.body;
  };
  const { gathering: { id }, visit } = await post('', { screen: { id: 'tv', shared: true } });
  await post(`/${id}/join`, { attendee: { name: 'Robin' }, screen: { id: 'page' } });
  const { gathering } = await post(`/${id}/activities`, { visit, kind: 'counting' });
  await post(`/${id}/activities/${gathering.activity.id}/part`, { visit, part: 'player', attendeeId: gathering.attendees[0].id });
  expect((await request(result).get(`${root}/${id}`).query({ visit })).status).toBe(200);
  expect((await request(result).get(root + '/open')).body.gatherings).toMatchObject([{ id, people: 1 }]);
  await post(`/${id}/end`, { visit });
});

it('refuses with 400, 404 or 409, and hides what broke', async () => {
  const error = vi.fn();
  const { post, get, service } = plain({ logger: { ...logger, error } });
  const { body: { gathering: { id }, visit } } = await post('', coming);
  const { body: { gathering: { activity } } } = await post(`/${id}/activities`, { visit, kind: 'counting' });
  const on = `/${id}/activities/${activity.id}`;
  await post(`${on}/part`, { visit, part: 'player' });
  for (const [status, code, response] of [
    [400, 'invalid_attendee', await post('', { ...coming, attendee: 'alex' })],
    [400, 'unknown_activity', await post(`/${id}/activities`, { visit, kind: 'nothing' })],
    [400, 'action_required', await post(`${on}/act`, { visit })],
    [404, 'no_such_visit', await get(`/${id}`)],
    [404, 'no_such_activity', await post(`/${id}/activities/x/close`, { visit })],
    [409, 'unknown_action', await post(`${on}/act`, { visit, action: { type: 'sing' } })],
  ]) expect([response.status, response.body.error]).toEqual([status, code]);
  service.viewFor = () => { throw new Error('secret path'); };
  const broken = await get(`/${id}?visit=${visit}`);
  expect(broken.status).toBe(500);
  expect(JSON.stringify([broken.body, error.mock.calls])).not.toContain('secret');
});

it('the live topic says only that a gathering changed', async () => {
  const { post, publish } = plain();
  const { body: { gathering: { id, number } } } = await post('', coming);
  expect(publish.mock.calls).toEqual([[{ event: 'changed', id, number }]]);
});

it('starts with nothing when everything about the files fails', async () => {
  const error = vi.fn();
  const scheduleEvery = vi.fn(() => () => {});
  const { start } = module({ scheduleEvery, logger: { info() { throw new Error('no log'); }, warn() {}, error } });
  await start();
  expect(scheduleEvery).toHaveBeenCalled();
  expect(error).toHaveBeenCalledWith('gathering.start-failed', { code: 'Error' });
});

it('is there again after a restart, and looks for abandoned ones from then on', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'gatherings-'));
  const { post } = plain({ directory });
  const { body: { gathering: { id }, visit } } = await post('', coming);
  const scheduleEvery = vi.fn(() => () => {});
  const later = plain({ directory, scheduleEvery });
  await later.start();
  expect((await later.get(`/${id}?visit=${visit}`)).body.gathering.attendees).toMatchObject([{ person: 'alex' }]);
  expect(scheduleEvery).toHaveBeenCalledWith(60_000, expect.any(Function));
});
