import { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';
import { AccessWarnings } from '#apps/auth/AccessWarnings.mjs';
import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { inheritHttp } from './inheritedHttp.mjs';
import { appOf, createJudge, declaredCatalogVersion, createWarningMode, routesWithoutContract, watchRoutes } from './accessWarningMode.mjs';
import { routeOperationIds } from './warningOperations.mjs';
import { gamingSessionNeedsHost } from '../../../../__app_modules/games/party-games/server/composition/gamingHttp.mjs';

const settle = () => new Promise(resolve => setImmediate(resolve));
const row = { operation: 'GET /api/v1/things', surfaceId: 'http.things' };

const createGame = 'POST /api/v1/gaming/sessions';
const game = { definition_id: 'dice:ready-dice', surface_id: 'ready-surface', participants: [] };

function gameForecast(body, { roles = ['owner'], operation = createGame, signedIn = true,
  effect = 'allow', serviceFor, needsHost = gamingSessionNeedsHost } = {}) {
  const identity = { householdId: 'home', actor: { kind: 'account', id: 'account' },
    membership: { personId: 'admin', roles }, session: { id: 'session' } };
  const runtime = {
    primary: 'home', identityFor: () => signedIn ? identity : null, catalog: createFoundationActionCatalog(),
    routes: { enabledFor: () => true, isCurrent: () => true }, sessionStore: { resolve: () => identity.session },
    accessService: { authorize: async () => ({ effect }) },
  };
  const rules = inheritHttp({ runtime, primary: 'home', enforce: true }, []);
  const judge = createJudge({ runtime, rules, appRoutes: {}, serviceFor, gamingSessionNeedsHost: needsHost });
  const request = asked(operation);
  request.row = rules.classify(request.req.method, request.req.path, request.layer, false);
  Object.assign(request.req, { body, roles: ['sysadmin'], user: signedIn ? { sub: 'legacy-name', roles: ['sysadmin'] } : undefined });
  return judge(request);
}

it('forecasts the owner’s empty game using the signed-in roles despite network sysadmin', async () => {
  expect(await gameForecast(game)).toMatchObject({ effect: 'refuse', reason: 'host_required', permission: 'gaming.write' });
});

it.each([
  ['empty', {}, 'refuse'],
  ['self', { participants: [{ id: 'admin' }] }, 'allow'],
  ['self by user id', { participants: [{ user_id: 'admin' }] }, 'allow'],
  ['other', { participants: [{ id: 'legacy-name' }] }, 'refuse'],
  ['mixed', { participants: [{ id: 'admin' }, { id: 'private-player' }] }, 'refuse'],
  ['seated', { participants: [{ id: 'admin' }], seats: [{ id: 'private-seat' }] }, 'refuse'],
])('checks a %s game for a member and a host', async (_label, input, effect) => {
  const body = { ...game, ...input };
  const answer = await gameForecast(body, { roles: ['member'] });
  expect(answer.effect).toBe(effect);
  expect(answer.reason).toBe(effect === 'refuse' ? 'host_required' : undefined);
  expect(JSON.stringify(answer)).not.toMatch(/ready-dice|ready-surface|private-|legacy-name/);
  expect(await gameForecast(body, { roles: ['gaming-host'] })).toMatchObject({ effect: 'allow' });
});

it('only checks a permitted account creating an ordinary game', async () => {
  const needsHost = vi.fn(() => true);
  expect(await gameForecast(game, { needsHost, signedIn: false })).toMatchObject({ reason: 'sign_in_or_enrolled_device_required' });
  expect(await gameForecast(game, { needsHost, effect: 'deny' })).toMatchObject({ reason: 'not_permitted' });
  expect(await gameForecast(game, { needsHost, effect: 'unavailable' })).toMatchObject({ reason: 'rules_unavailable' });
  const serviceFor = async () => ({ id: 'service', calls: [{ operation: createGame }] });
  expect(await gameForecast(game, { needsHost, serviceFor })).toMatchObject({ effect: 'allow', caller: 'service' });
  expect(await gameForecast(game, { needsHost, operation: 'POST /api/v1/gaming/diagnostics/sessions' })).toMatchObject({ effect: 'allow' });
  expect(await gameForecast(game, { needsHost, operation: 'GET /api/v1/gaming/sessions' })).toMatchObject({ effect: 'allow' });
  expect(needsHost).not.toHaveBeenCalled();
  expect(await gameForecast(game, { needsHost: () => { throw new Error('private'); } })).toMatchObject({ effect: 'allow' });
});

it('leaves incomplete and malformed game requests alone', async () => {
  for (const body of [undefined, {}, { ...game, session_id: 'reserved' }, { ...game, participants: [null] },
    { ...game, participants: [{}] }, { ...game, seats: 'bad' }, { ...game, seats: [null] }]) {
    expect(await gameForecast(body)).toMatchObject({ effect: 'allow' });
  }
  expect(await gameForecast(game, { roles: null })).toMatchObject({ effect: 'allow' });
});

it.each([
  ['array setup', { setup: [] }],
  ['null setup', { setup: null }],
  ['string seed', { seed: '0' }],
  ['numeric surface', { surface_id: 7 }],
  ['duplicate seats', { seats: [{ id: 'one' }, { id: 'one' }] }],
])('keeps the permission result for a game with %s', async (_label, input) => {
  expect(await gameForecast({ ...game, ...input })).toMatchObject({ effect: 'allow' });
});

it('still predicts a host refusal with a valid setup, zero seed and named surface', async () => {
  expect(await gameForecast({ ...game, setup: {}, seed: 0, surface_id: 'ready-surface' }))
    .toMatchObject({ effect: 'refuse', reason: 'host_required' });
});

it('identifies an unreadable credential store without logging the household or the key', async () => {
  const layer = { handle: (_req, _res, next) => next() };
  const warnings = { record: vi.fn() }, logger = { error: vi.fn() };
  const operation = 'GET /api/v1/ping';
  const problem = Object.assign(new Error('Household credential store is unavailable'), {
    code: 'store_unreadable', context: { householdId: 'private-canary', credentialId: 'secret-canary' },
  });
  watchRoutes({ routes: new Map([[layer, [{ operation, surfaceId: 'http.platform' }]]]), warnings, logger,
    judge: async () => { throw problem; } });
  await request(layer);
  expect(logger.error).toHaveBeenCalledWith('iam.warning.judge_failed', {
    route: operation, code: 'store_unreadable', error: 'Household credential store is unavailable',
  });
  expect(warnings.record).toHaveBeenCalledWith({ effect: 'failed', route: operation });
});

function request(layer, statusCode = 200) {
  const req = { method: 'GET', params: { id: 'one' }, get: () => undefined };
  const res = Object.assign(new EventEmitter(), { statusCode });
  layer.handle(req, res, () => {});
  req.params = {};
  res.emit('close');
  return settle();
}

it('runs the route first, unchanged, and judges it once the answer is out', async () => {
  const order = [];
  const original = () => order.push('handled');
  const layer = { handle: original };
  const warnings = { record: vi.fn() };
  const judge = vi.fn(async ({ params }) => { order.push('judged ' + params.id); return { effect: 'refuse', route: row.operation }; });
  const stop = watchRoutes({ routes: new Map([[layer, [row]]]), judge, warnings });
  await request(layer);
  expect(order).toEqual(['handled', 'judged one']);
  expect(warnings.record).toHaveBeenCalledWith({ effect: 'refuse', route: row.operation, app: null });
  // Refused today already, so there is nothing to warn about.
  await request(layer, 403);
  expect(judge).toHaveBeenCalledTimes(1);
  // It is counted as not judged, so a quiet log is not read as nothing to fix.
  const counted = { record: vi.fn(), skipped: vi.fn() };
  const other = { handle: () => {} };
  watchRoutes({ routes: new Map([[other, [row]]]), judge, warnings: counted });
  await request(other, 404);
  expect(counted.skipped).toHaveBeenCalledTimes(1);
  expect(counted.skipped).toHaveBeenCalledWith(row.operation, 404);
  expect(counted.record).not.toHaveBeenCalled();
  stop();
  expect(layer.handle).toBe(original);
});

it('lets a separate observer sample only terminal authorization refusals after the answer', async () => {
  const original = vi.fn();
  const layer = { handle: original };
  const result = { effect: 'allow', permission: 'example.read', route: row.operation };
  const judge = vi.fn(async ({ observeService }) => {
    expect(observeService).toBeUndefined();
    return result;
  });
  const observed = vi.fn();
  const warnings = { record: vi.fn(), skipped: vi.fn(), sampleRefusal: vi.fn(() => observed) };
  watchRoutes({ routes: new Map([[layer, [row]]]), judge, warnings });
  for (const status of [400, 401, 403, 404, 409, 500]) await request(layer, status);
  expect(original).toHaveBeenCalledTimes(6);
  expect(warnings.skipped.mock.calls).toEqual([400, 401, 403, 404, 409, 500].map(status => [row.operation, status]));
  expect(warnings.record).not.toHaveBeenCalled();
  expect(warnings.sampleRefusal).toHaveBeenCalledTimes(2);
  expect(judge).toHaveBeenCalledTimes(2);
  expect(observed).toHaveBeenCalledTimes(2);
  // Do not manufacture agreement from the response status.
  expect(observed).toHaveBeenCalledWith({ ...result, app: null });
  warnings.sampleRefusal.mockReturnValue(null);
  await request(layer, 401);
  expect(judge).toHaveBeenCalledTimes(2);
  // A broken harness must leave the sample missing, never surface an
  // unhandled rejection from a response's close listener or log a live event.
  const broken = vi.fn(() => { throw new Error('observer failed'); });
  warnings.sampleRefusal.mockReturnValue(broken);
  await request(layer, 403);
  expect(broken).toHaveBeenCalledTimes(1);
  warnings.sampleRefusal.mockImplementation(broken);
  await request(layer, 401);
  expect(warnings.record).not.toHaveBeenCalled();
});

it('a judge that breaks is reported once and never reaches the request', async () => {
  const layer = { handle: vi.fn() };
  const warnings = { record: vi.fn() };
  const logger = { error: vi.fn() };
  watchRoutes({ routes: new Map([[layer, [row]]]), warnings, logger, judge: () => { throw new Error('broken'); } });
  await request(layer);
  await request(layer);
  expect(layer.handle.mock === undefined).toBe(true);
  expect(logger.error).toHaveBeenCalledTimes(1);
  expect(warnings.record.mock.calls).toEqual([[{ effect: 'failed', route: row.operation }], [{ effect: 'failed', route: row.operation }]]);
});

it('reports the mounted pattern for a refusal and a judge failure without the concrete URL', async () => {
  const layer = { handle: vi.fn() };
  const warnings = { record: vi.fn(), skipped: vi.fn() };
  const mountedOperation = 'GET /api/v1/things/:id';
  watchRoutes({ routes: new Map([[layer, [{ ...row, operation: 'GET /things/:id', mountedOperation }]]]),
    warnings, judge: () => { throw new Error('private'); } });
  await request(layer, 401);
  await request(layer);
  expect(warnings.skipped).toHaveBeenCalledWith(mountedOperation, 401);
  expect(warnings.record).toHaveBeenCalledWith({ effect: 'failed', route: mountedOperation });
});

it('a switch that cannot be read, or a judge that cannot be built, leaves the house running', () => {
  const logger = { error: vi.fn(), info: vi.fn() };
  const ticks = [];
  let read = () => { throw new Error('unreadable'); };
  const mode = createWarningMode({ logger, clock: Date.now, dataService: { system: { readStrictEntry: () => read() } },
    configService: { getDefaultHouseholdId() { throw new Error('no household'); } },
    releasePinned: true, advise: () => {}, signedIn: () => null, setTimer: fn => { ticks.push(fn); return {}; }, clearTimer() {} });
  expect(mode.active()).toBe(false);
  ticks[0]();
  expect(logger.error).toHaveBeenCalledTimes(1);
  read = () => ({ found: true, value: { enabled: false, warn: true } });
  ticks[0]();
  expect(logger.error).toHaveBeenLastCalledWith('iam.warning.unavailable', { error: 'no household' });
  // Full enforcement already refuses, so it wins over a leftover warning flag.
  read = () => ({ found: true, value: { enabled: true, warn: true } });
  ticks[0]();
  expect(mode.active()).toBe(false);
  expect(logger.error).toHaveBeenCalledTimes(2);
});

it('names the page that asked, or the kind of program when there is no page', () => {
  const from = headers => appOf({ get: name => headers[name] });
  expect(from({ Referer: 'https://station.test/fitness/menu', 'User-Agent': 'Mozilla/5.0' })).toBe('fitness');
  expect(from({ 'User-Agent': 'Dalvik/2.1.0 (Linux; U; Android 14)' })).toBe('program:android');
  expect(from({ 'User-Agent': 'mpv 0.37' })).toBe('program:player');
  expect(from({ 'User-Agent': 'curl/8.5.0' })).toBe('program:script');
  expect(from({ 'User-Agent': 'Mozilla/5.0 (X11)' })).toBe('browser');
  expect(from({})).toBeNull();
});

// What the judge needs of the rules, and no more: nobody is signed in and no key is a service's.
function judgeOf({ rule = null, withoutContract = () => false, authorize = (_rule, _req, _res, next) => next() } = {}) {
  const runtime = { primary: 'home', identityFor: () => null, withoutContract, accessService: {} };
  return createJudge({ runtime, rules: { ruleFor: () => rule, authorize }, appRoutes: {} });
}
const asked = (operation, headers = {}) => {
  const [method, path] = operation.split(' ');
  const req = { method, originalUrl: path, path, headers, get: name => headers[name] };
  return { layer: {}, row: { operation, surfaceId: 'http.sample' }, req, params: {} };
};

function pairedJudge() {
  const runtime = { primary: 'home', identityFor: () => null, catalog: createFoundationActionCatalog(),
    routes: { enabledFor: () => true } };
  const rules = inheritHttp({ runtime, primary: 'home', enforce: true }, []);
  const verifyStation = vi.fn(async () => ({ kind: 'device', householdId: 'home', id: 'panel', grants: [] }));
  const judge = createJudge({ runtime, rules, stations: { registry: { verifyStation } }, appRoutes: {} });
  const check = (operation, surfaceId) => {
    const sample = asked(operation, { Cookie: '__Host-dayside_station=sample', Host: 'example.test' });
    sample.req.secure = true;
    sample.row = surfaceId ? { channel: 'http', surfaceId, operation }
      : rules.classify(sample.req.method, sample.req.path, sample.layer, false);
    return judge(sample);
  };
  return { check, verifyStation };
}

it.each(['GET', 'HEAD'])('honours the public %s build route before the screen filter', async method => {
  const { check, verifyStation } = pairedJudge();
  expect(await check(method + ' /build.txt')).toMatchObject({ effect: 'allow', permission: null });
  expect(verifyStation).not.toHaveBeenCalled();
});

it('retains the screen check for routes inside the API where the middleware actually runs', async () => {
  const { check } = pairedJudge();
  expect(await check('GET /api/v1/ping')).toMatchObject({ effect: 'refuse', reason: 'not_open_to_this_screen' });
  expect(await check(createGame)).toMatchObject({ effect: 'refuse', caller: 'screen', reason: 'not_open_to_this_screen' });
});

it('attributes a paired screen refusal to the same finance permission as a browser', async () => {
  const { check } = pairedJudge();
  expect(await check('GET /api/v1/finance/data/daytoday', 'finance-household')).toMatchObject({
    effect: 'refuse', reason: 'not_open_to_this_screen', caller: 'screen', permission: 'finance.daytoday.read', needs: ['account'],
  });
});

it('distinguishes a mounted device operation waiting for review from a genuinely missing rule', async () => {
  const dataService = { system: { readStrictEntry: () => ({ found: false }) } };
  const withoutContract = routesWithoutContract({ dataService, clock: () => 0, contractsOn: () => true });
  const judge = judgeOf({ withoutContract });
  const taps = asked('POST /:deviceId/nfc/taps');
  taps.row.mountedOperation = 'POST /api/v1/device/:deviceId/nfc/taps';
  expect(await judge(taps)).toMatchObject({
    effect: 'refuse', reason: 'device_review_pending', route: taps.row.mountedOperation,
  });

  const unknown = asked('POST /api/v1/device/:deviceId/undeclared');
  expect(await judge(unknown)).toMatchObject({ effect: 'allow' });
  unknown.row.surfaceId = 'unattributed-http';
  expect(await judge(unknown)).toMatchObject({
    effect: 'refuse', reason: 'no_rule_for_route', route: unknown.row.operation,
  });
});

it('knows which routes the device contract leaves uncovered until its review is filed', () => {
  const manifests = () => [{ version: 1, owner: 'sample-owner', permissions: [], operations: [
    { operation: 'POST /api/v1/sample/:deviceId/taps', action: 'sample.taps.submit' },
    { operation: 'GET /api/v1/sample/:deviceId/meetings', action: 'device.meetings.read' },
  ] }];
  let filed = [];
  let on = true;
  let now = 0;
  const dataService = { system: { readStrictEntry(path) {
    if (filed === null) throw new Error('unreadable receipt');
    return { found: filed.includes(path) };
  } } };
  const uncovered = routesWithoutContract({ dataService, clock: () => now, contractsOn: () => on, manifests,
    expand: manifest => ({ declaration: manifest }) });
  expect(uncovered('POST /api/v1/sample/:deviceId/taps')).toBe(true);
  // The meeting permissions are installed with or without the review.
  expect(uncovered('GET /api/v1/sample/:deviceId/meetings')).toBe(false);
  expect(uncovered('GET /api/v1/elsewhere')).toBe(false);
  on = false;
  expect(uncovered('POST /api/v1/sample/:deviceId/taps')).toBe(false);
  on = true;
  for (const records of [['auth/nfc-contract-review'], ['auth/nfc-contract-active'], null]) {
    filed = records;
    now += 60_000;
    expect(uncovered('POST /api/v1/sample/:deviceId/taps')).toBe(false);
  }
});

it('reports the embedded route check without trying to repeat a station challenge', async () => {
  const authorize = vi.fn();
  const rule = { action: 'device.write', deviceBinding: 'embedded', policy: { callerKinds: ['device'] } };
  const judge = judgeOf({ rule, authorize });
  const route = 'POST /api/v1/device/station/challenge';
  expect(await judge(asked(route, {}))).toMatchObject({ effect: 'unchecked', route, reason: 'route_check' });
  expect(authorize).not.toHaveBeenCalled();
});

it('lets a phone into its inbox with the key it was enrolled with, and not with an older token', async () => {
  const rule = { action: 'device.inbox.write', deviceBinding: 'phone', policy: { callerKinds: ['device'] } };
  // The enforcing check: a phone is whoever its verified key says it is.
  const authorize = (_rule, req, res, next) => (req.verifyWorkload ? next() : res.sendStatus(403));
  const judge = judgeOf({ rule, authorize });
  const poll = token => judge(asked('GET /api/v1/device/:deviceId/commands',
    { 'X-Dayside-Device': 'fleet:sample-phone', ...(token && { Authorization: 'Bearer ' + token }) }));
  expect((await poll('dlsc1~home~sample-phone~1~secret')).effect).toBe('allow');
  expect(await poll('an-older-token')).toMatchObject({ effect: 'refuse', reason: 'needs_enrolled_device_or_service', device: 'fleet:sample-phone' });
  expect(await poll(null)).toMatchObject({ effect: 'refuse', reason: 'needs_enrolled_device_or_service' });
});

// A signed-in member the rules refuse, asked for with everything a request can carry that a log must not.
const memberRule = { action: 'things.read', policy: { callerKinds: ['account'] } };
const refusing = (_rule, _req, res) => res.sendStatus(403);
function memberJudge(personId) {
  const membership = { personId, displayName: 'Canary Display Name', name: 'Canary Display Name', roles: ['member'] };
  const identity = { householdId: 'home', actor: { kind: 'account', id: 'account-canary-1' }, membership, session: { id: 'session-canary' } };
  const runtime = { primary: 'home', identityFor: () => identity, withoutContract: () => false, accessService: {}, memberIdOf: () => personId };
  return createJudge({ runtime, rules: { ruleFor: () => memberRule, authorize: refusing }, appRoutes: {} });
}
const carrying = { Cookie: 'dayside_session=canary-cookie', Authorization: 'Bearer canary-token', Referer: 'https://station.test/things/list?canary-referer=1' };
function recorder(options) {
  const logger = { warn: vi.fn(), info: vi.fn() };
  return { logger, warnings: new AccessWarnings({ logger, clock: () => 1, ...options }) };
}

it('a warning says which member, by id, and carries nothing else of the person or the request', async () => {
  const { logger, warnings } = recorder({ operationIdOf: () => 'things.read.one', policyRevision: () => 3 });
  for (const personId of ['member-a', 'member-a', 'member-b']) {
    const call = asked('GET /api/v1/things/:id', carrying);
    call.req.originalUrl = '/api/v1/things/7?secret=canary-query';
    call.req.user = { sub: personId, name: 'Canary Display Name' };
    warnings.record({ ...await memberJudge(personId)(call), app: appOf(call.req) });
  }
  warnings.summarize();
  const events = logger.warn.mock.calls.filter(([event]) => event === 'iam.warning.would_refuse').map(([, value]) => value);
  expect(events).toEqual([
    expect.objectContaining({ callerKind: 'person', callerId: 'member-a', operationId: 'things.read.one', permission: 'things.read',
      reason: 'not_permitted', roles: 'member', policyRevision: 3, route: 'GET /api/v1/things/:id', app: 'things' }),
    expect.objectContaining({ callerKind: 'person', callerId: 'member-b' }),
  ]);
  expect(JSON.stringify([logger.warn.mock.calls, logger.info.mock.calls, warnings.list()])).not.toMatch(/canary/i);
});

it('a caller with no id is still judged, and is one kind however often it asks', async () => {
  const { logger, warnings } = recorder({});
  const runtime = { primary: 'home', identityFor: () => null, withoutContract: () => false, accessService: {} };
  const judge = createJudge({ runtime, rules: { ruleFor: () => memberRule, authorize: refusing }, appRoutes: {} });
  // Nobody signed in, then an unpaired device that only claims a name.
  for (const headers of [{}, {}, { 'X-Dayside-Device': 'fleet:unpaired' }, { 'X-Dayside-Device': 'fleet:unpaired' }]) {
    const call = asked('GET /api/v1/things/:id', headers);
    warnings.record({ ...await judge(call), app: appOf(call.req) });
  }
  expect(warnings.list()).toEqual([
    expect.objectContaining({ callerKind: 'anonymous', callerId: null, caller: 'nobody signed in', reason: 'sign_in_required', count: 2 }),
    expect.objectContaining({ callerKind: 'anonymous', callerId: null, caller: 'device', device: 'fleet:unpaired', count: 2 }),
  ]);
  expect(logger.warn).toHaveBeenCalledTimes(2);
});

const nfcWarningContracts = () => ({ operations: ['read', 'map', 'remove'].map(variant => ({ operation: 'POST /api/v1/admin/household/nfc',
  operationId: 'nfc.household', variant, action: 'nfc.household.' + variant, access: 'protected' })) });

it('the catalog version follows what is declared, not the order it is read in', () => {
  const one = { operations: [{ operationId: 'a', operation: 'GET /a' }], permissions: [{ id: 'a.read', defaultRoles: ['owner'] }] };
  const two = { operations: [{ operationId: 'b', operation: 'GET /b' }], permissions: [] };
  const version = declaredCatalogVersion([one, two]);
  expect(version).toMatch(/^warn-[0-9a-f]{16}$/);
  expect(declaredCatalogVersion([two, one])).toBe(version);
  expect(declaredCatalogVersion([{ ...one, permissions: [{ id: 'a.read', defaultRoles: ['owner', 'member'] }] }, two])).not.toBe(version);
});

it('names the variant a request asked for, and none where the route alone cannot tell', async () => {
  const contracts = nfcWarningContracts();
  const operationIdOf = routeOperationIds({ owners: () => ['nfc'], load: () => [contracts], expand: manifest => ({ declaration: manifest }) });
  const { logger, warnings } = recorder({ operationIdOf, catalogVersion: () => 'warn-0123456789abcdef' });
  const route = 'POST /api/v1/admin/household/nfc';
  for (const variant of ['map', 'remove', null]) {
    const entry = variant && contracts.operations.find(row => row.variant === variant);
    const runtime = { primary: 'home', identityFor: () => null, withoutContract: () => false, accessService: {},
      nativeWarningFor: () => ({ select: () => entry ? { entry } : null }) };
    const judge = createJudge({ runtime, rules: { ruleFor: () => ({ ...memberRule, nativeContract: Boolean(entry) }), authorize: refusing }, appRoutes: {} });
    warnings.record({ ...await judge(asked(route, {})), app: null });
  }
  const events = logger.warn.mock.calls.filter(([event]) => event === 'iam.warning.would_refuse').map(([, value]) => value);
  expect(events.map(row => row.operationId)).toEqual(['nfc.household~map', 'nfc.household~remove', null]);
  expect(events.map(row => row.catalogVersion)).toEqual(Array(3).fill('warn-0123456789abcdef'));
});

it('finds a route\'s operation id in the contracts, and skips an owner whose contract cannot be read', () => {
  const manifests = { good: { operations: [
    { operation: 'GET /api/v1/things', operationId: 'things.list', variant: '' },
    { operation: 'GET /api/v1/things/:id', operationId: 'things.one', variant: 'mobile' },
    { operation: 'GET /api/v1/things/:id', operationId: 'things.one', variant: 'later' }, { operation: 'GET /api/v1/unnamed' }] } };
  const load = vi.fn(([owner]) => { if (owner === 'broken') throw new Error('unreadable'); return [manifests[owner]]; });
  const idOf = routeOperationIds({ owners: () => ['broken', 'good'], load, expand: manifest => ({ declaration: manifest }) });
  expect(idOf('GET /api/v1/things')).toBe('things.list');
  expect(idOf('GET /api/v1/things/:id')).toBeNull();
  expect(idOf('GET /api/v1/unnamed')).toBeNull();
  expect(idOf('WS connect')).toBeNull();
  expect(idOf(null)).toBeNull();
  expect(load).toHaveBeenCalledTimes(2);
});
