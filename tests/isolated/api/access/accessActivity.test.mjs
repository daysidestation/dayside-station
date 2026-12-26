import { EventEmitter } from 'node:events';
import { afterEach, expect, it, vi } from 'vitest';
import * as backgroundService from '#apps/auth/backgroundService.mjs';
import { currentService, readService, serviceAccess } from '#api/middleware/serviceAccess.mjs';
import { createAccessActivity, createAccessModelSources } from '#composition/access/accessModelSources.mjs';
import { createJudge, socketJudge, watchRoutes } from '#composition/access/accessWarningMode.mjs';
import { unscopedHousehold } from './_unscopedHousehold.mjs';

const id = 'house-upkeep';
const operation = 'GET /api/v1/fitness/emergency';
const request = () => ({
  method: 'GET', path: '/fitness/emergency', originalUrl: '/api/v1/fitness/emergency', baseUrl: '/api/v1',
  url: '/fitness/emergency', householdId: 'home', headers: { authorization: 'Bearer dlsc1~sample' },
  get: () => undefined,
});
const response = () => Object.assign(new EventEmitter(), {
  statusCode: 200, writableFinished: true, set() {}, sendStatus(code) { this.statusCode = code; },
});
let house;
afterEach(() => house?.remove());

it('can refresh the model for a scoped warning read without waiting out the page cache', async () => {
  house = unscopedHousehold();
  const sources = createAccessModelSources({ ...house, clock: () => 1000 });
  const before = await sources.model();
  expect(await sources.model()).toBe(before);
  const refreshed = await sources.model({ fresh: true });
  expect(refreshed).not.toBe(before);
  expect(await sources.model()).toBe(refreshed);
});

it('reads only the sign-in time and this installation’s last service call through the existing cache', async () => {
  house = unscopedHousehold();
  house.configService.getHouseholdDevices = () => ({ devices: { panel: { fleet: true }, spare: { fleet: true } } });
  const signedIn = { at: 123, keeper: 'private' };
  const stations = { registry: { stations: async () => [
    { id: 'panel', credentialId: 'secret', signedIn }, { id: 'spare', signedIn },
  ] } };
  let now = 1000;
  const clock = () => now;
  const activity = createAccessActivity({ householdId: 'home', clock });
  const sources = createAccessModelSources({ ...house, stations, clock, activity });
  const first = (await sources.model()).summary().index;
  expect(first.screens).toEqual([
    { id: 'panel', label: 'panel', paired: true, areas: [], lastSeenAt: 123 },
    { id: 'spare', label: 'spare', paired: false, areas: [], lastSeenAt: null },
  ]);
  activity.record('east', id);
  expect(activity.lastCalledAt('home', id)).toBeNull();
  const registry = { verify: async () => ({ kind: 'service', id }) };
  const serviceFor = req => readService({ backgroundService, registry, householdId: 'home', facts: () => ({}) }, req);
  const judge = createJudge({ runtime: { primary: 'home', identityFor: () => null }, rules: { ruleFor: () => null }, serviceFor });
  const layer = { handle() {} };
  watchRoutes({ routes: new Map([[layer, [{ operation }]]]), judge, warnings: { record() {} }, activity });
  const res = response();
  layer.handle(request(), res);
  res.emit('close');
  await new Promise(resolve => setImmediate(resolve));
  expect(first.services.find(row => row.id === id).lastCalledAt).toBeNull();
  now += 5000;
  const second = (await sources.model()).summary().index;
  expect(second.services.find(row => row.id === id).lastCalledAt).toBe(1000);
  expect(createAccessActivity({ householdId: 'home', clock }).lastCalledAt('home', id)).toBeNull();
});

it('observes only completed, reverified live calls on the handler list', async () => {
  const activity = createAccessActivity({ householdId: 'home', clock: () => 1234 });
  vi.spyOn(activity, 'record');
  const registry = { verify: vi.fn(async () => ({ kind: 'service', id, credentialId: 'secret', version: 1 })) };
  const middleware = serviceAccess({ backgroundService, registry, scopedAuth: { routes: { enabledFor: () => true } },
    installationHousehold: 'home', facts: () => ({}), activity });
  async function call({ status = 200, operations = [operation], householdId = 'home', recheck = false } = {}) {
    const req = { ...request(), householdId };
    const res = response();
    await middleware(req, res, () => {});
    const allowed = await currentService(req, operations);
    if (recheck) expect(await currentService(req, ['GET /other'])).toBe(false);
    res.statusCode = status;
    res.emit('finish');
    return allowed;
  }
  expect(await call({ householdId: 'east' })).toBe(false);
  expect(await call({ operations: ['GET /other'] })).toBe(false);
  expect(await call({ status: 403 })).toBe(true);
  expect(await call({ recheck: true })).toBe(true);
  registry.verify.mockResolvedValueOnce({ kind: 'service', id, credentialId: 'secret', version: 1 }).mockResolvedValueOnce(null);
  expect(await call()).toBe(false);
  expect(activity.record).not.toHaveBeenCalled();
  await call();
  expect(activity.lastCalledAt('home', id)).toBe(1234);
  activity.record.mockClear();
  activity.record.mockImplementation(() => { throw new Error('clock'); });
  expect(await call()).toBe(true);
  expect(activity.record.mock.calls).toEqual([['home', id]]);
});

it('counts only completed, listed HTTP calls in Warn, excluding previews and sockets', async () => {
  const activity = createAccessActivity({ householdId: 'home', clock: () => 1234 });
  vi.spyOn(activity, 'record');
  const runtime = { primary: 'home', identityFor: () => null };
  const registry = { verify: vi.fn(async () => ({ kind: 'service', id })) };
  const serviceFor = req => readService({ backgroundService, registry, householdId: 'home', facts: () => ({ switches: [] }) }, req);
  const warnings = { record: vi.fn() };
  const judge = createJudge({ runtime, rules: { ruleFor: () => null }, serviceFor, activity });
  const layer = { handle() {} };
  const row = { operation };
  watchRoutes({ routes: new Map([[layer, [row]]]), judge, warnings, activity });
  async function call(changes = {}, result = {}, mutate = () => {}) {
    const res = Object.assign(response(), result);
    const req = { ...request(), ...changes };
    layer.handle(req, res, () => {});
    mutate(req);
    res.emit('close');
    await new Promise(resolve => setImmediate(resolve));
  }
  await judge({ layer, row, req: request(), params: {} });
  await socketJudge({ runtime, warnings, signedIn: () => null, serviceFor, activity }).connected('one', request());
  await call({ householdId: 'east' });
  await call({ body: { homeId: 'east' } });
  await call({ user: { sub: 'sample' } });
  await call({}, { writableFinished: false });
  await call({}, { statusCode: 403 });
  registry.verify.mockResolvedValueOnce(null);
  await call();
  await call({ headers: {} }, {}, req => { req.headers.authorization = 'Bearer dlsc1~sample'; });
  await call({ body: { homeId: 'east' } }, {}, req => { delete req.body.homeId; });
  row.operation = 'GET /other';
  await call();
  expect(activity.record).not.toHaveBeenCalled();
  row.operation = operation;
  await call();
  expect(activity.lastCalledAt('home', id)).toBe(1234);
  activity.record.mockClear();
  activity.record.mockImplementation(() => { throw new Error('clock'); });
  await call();
  expect(activity.record.mock.calls).toEqual([['home', id]]);
  expect(warnings.record).toHaveBeenLastCalledWith(expect.objectContaining({ effect: 'allow' }));
});

it('rejects an unmet service condition even if a handler edits the body', async () => {
  const activity = { record: vi.fn() };
  const runtime = { primary: 'home', identityFor: () => null };
  const registry = { verify: async () => ({ kind: 'service', id: 'playback-hub' }) };
  const serviceFor = req => readService({ backgroundService, registry, householdId: 'home',
    facts: () => ({ switches: ['switch.speaker'] }) }, req);
  const judge = createJudge({ runtime, rules: { ruleFor: () => null }, serviceFor });
  const layer = { handle() {} };
  const row = { operation: 'POST /api/v1/home/ha/call' };
  const first = { handle() {} };
  const routes = new Map([[first, [{ operation: 'POST /api/v1/home/*path' }]], [layer, [row]]]);
  watchRoutes({ routes, judge, warnings: { record() {} }, activity });
  for (const mutate of ['none', 'handler', 'prior-route']) {
    const req = { ...request(), method: 'POST', originalUrl: '/api/v1/home/ha/call', path: '/home/ha/call',
      body: { domain: 'switch', service: 'turn_on', data: { entity_id: 'switch.other' } } };
    const res = response();
    if (mutate === 'prior-route') {
      first.handle(req, res);
      req.body.data.entity_id = 'switch.speaker';
    }
    layer.handle(req, res);
    if (mutate === 'handler') req.body.data.entity_id = 'switch.speaker';
    res.emit('close');
    await new Promise(resolve => setImmediate(resolve));
  }
  expect(activity.record).not.toHaveBeenCalled();
});
