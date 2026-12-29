// @vitest-environment node
import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';
import { policyForHttp } from '#composition/access/routerPolicies.mjs';
import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { sharedScreenAreas, sharedScreenGrants, SHARED_SCREEN_AREAS, sharedScreenMatches, sharedScreenOperations } from '#apps/auth/sharedScreen.mjs';
import { roomAccess } from '#api/middleware/screenIdentityResolver.mjs';
import { permissionGate } from '#api/middleware/permissionGate.mjs';
import * as sharedScreenPolicy from '#apps/auth/sharedScreen.mjs';

const origin = 'https://station.example';
const grant = (action, id) => ({ action, scope: 'resource', effect: 'allow', resource: { type: 'app', id } });
const ran = vi.fn();
let app, current, atHandler, person;

const routes = ['GET /display/:source/*splat', 'GET /info/:source/*splat', 'GET /content/manifest/:source{/*splat}', 'GET /proxy/komga/page/:bookId/:page', 'POST /content/progress/:source{/*splat}', 'GET /home/weather', 'GET /auth/context', 'GET /home/events', 'POST /home/ha/script/:scriptId', 'GET /home/keyboard{/:keyboard_id}', 'POST /home/ha/call',
  'GET /finance/data/daytoday', 'GET /economy/users/:userId/bank', 'GET /lifelog/weight', 'GET /health/daily', 'GET /admin/apps',
  'GET /fitness/sessions/:sessionId', 'DELETE /fitness/sessions/:sessionId', 'GET /fitness/sessions/dates', 'POST /play/log', 'GET /list/:source{/*splat}',
  'GET /device/:deviceId', 'GET /device/:deviceId/screens', 'GET /device/:deviceId/screen/override', 'DELETE /device/:deviceId/screen/override', 'POST /device/:deviceId/screen/override', 'GET /prewarm/:token', 'GET /device/:deviceId/mix', 'PUT /device/:deviceId/mix/surface', 'GET /device/:deviceId/off', 'GET /device/:deviceId/screen/toggle', 'GET /device/:deviceId/screen/:state', 'PUT /device/:deviceId/mix', 'GET /device/:deviceId/on', 'POST /device/:deviceId/load',
  'POST /device/:deviceId/session/item-action/:operationId/:action', 'POST /system/boot-error', 'POST /client-log', 'POST /system/reload',
  'GET /shutdown/status', 'GET /proxy/media{/*splat}', 'GET /device/config', 'GET /home/calendar', 'GET /static/img/*splat',
  'GET /piano/users/:userId/progress', 'PUT /piano/users/:userId/preferences', 'PUT /piano/users/:userId/program-assignments',
  'GET /gaming/environments/party-games/profile', 'POST /gaming/sessions', 'GET /gaming/sessions/:sessionId', 'GET /gaming/media/*splat', 'POST /gaming/diagnostics/sessions',
  'GET /emulator/library', 'GET /emulator/handheld', 'GET /emulator/handheld/presentation/:runner', 'GET /emulator/saves/:system/:gameId', 'PUT /emulator/checkpoint/:system/:gameId', 'POST /emulator/effects/:effectId',
  'POST /emulator/bt/pair', 'POST /arcade-game-sessions/observations', 'GET /arcade-bluetooth/:deviceId', 'POST /arcade-game-sessions/grants',
  'GET /school/report', 'POST /school/self-service/act', 'GET /school/teacher/today', 'GET /school/teacher/day', 'GET /school/status-board/day', 'GET /school/status-board/coins', 'PUT /school/calendar', 'GET /economy/users/:userId/wallet'];

beforeEach(async () => {
  ran.mockClear();
  atHandler = null;
  person = null;
  current = { kind: 'device', householdId: 'home', id: 'den', credentialId: 'key', version: 1,
    grants: [grant('room.view', 'home'), grant('activity.record', 'home')] };
  const catalog = createFoundationActionCatalog();
  const people = [{ personId: 'pat', storageKey: 'patrick', active: true }, { personId: 'gone', storageKey: 'gone', active: false }];
  const find = field => (household, value) => household === 'home' ? people.find(row => row[field] === value) ?? null : null;
  const runtime = { catalog, routes: { enabledFor: () => true }, directory: { member: find('personId'), storageOwner: find('storageKey') } };
  const appRoutes = { home: ['home/*'], fitness: ['fitness/*'], admin: ['admin/*', 'device/*'], finance: ['finance/*'] };
  const { result } = await captureExpressAssembly({ Router: express.Router, catalog,
    policyRuntime: () => ({ runtime, primary: 'home', enforce: true }),
    assemble() {
      const server = express();
      server.set('trust proxy', 'loopback');
      server.use('/api/v1', express.json(), (req, _res, next) => { req.householdId = 'home'; if (person) req.user = person; next(); },
        roomAccess({ sharedScreen: sharedScreenPolicy, registry: { verifyStation: () => current }, installationHousehold: 'home', scopedAuth: runtime, appRoutes }),
        permissionGate({ requireAdmission: true, appRoutes, inheritedAdmission: (...args) => runtime.inheritedAdmission(...args) }),
        (_req, _res, next) => { atHandler?.(); next(); });
      for (const row of routes) {
        const [method, path] = row.split(' ');
        // Match the production router mount. Express supplies '/' inside the router.
        if (path === '/client-log') {
          server.use('/api/v1/client-log', express.Router().post('/', (_req, res) => { ran(row); res.json({}); }));
          continue;
        }
        server[method.toLowerCase()]('/api/v1' + path, (req, res) => { ran(row); res.json({ screen: req.screen?.id }); });
      }
      return server;
    } });
  app = result;
});
const call = (method, path, headers = {}) => request(app)[method]('/api/v1' + path).set({ Host: 'station.example',
  'X-Forwarded-Proto': 'https', Cookie: '__Host-dayside_station=synthetic', ...headers });
const own = { Origin: origin };
const refused = res => { if (![401, 403, 503].includes(res.status)) throw new Error(`${res.request.method} ${res.request.url} answered ${res.status} ${res.text}`); };

it.each([['tv', 'monitor'], ['monitor', 'tv']])('lets the paired %s read only the screens of its own device', async (id, other) => {
  current = { ...current, id, grants: sharedScreenGrants(id, [{ id: 'media', act: false }]) };
  for (const method of ['get', 'head']) {
    await call(method, `/device/${id}/screens`).expect(200);
    await call(method, `/device/${other}/screens`).expect(403);
  }
  expect(ran).toHaveBeenCalledTimes(2);
});

it('shows the household on the wall, and nothing of one person', async () => {
  await call('get', '/home/weather').expect(200, { screen: 'den' });
  await call('get', '/home/events').expect(200);
  await call('get', '/static/img/icon.svg').expect(200);
  for (const path of ['/finance/data/daytoday', '/economy/users/pat/bank', '/lifelog/weight', '/health/daily', '/admin/apps', '/home/calendar', '/device/config']) {
    await call('get', path).expect(403);
  }
  expect(ran).toHaveBeenCalledTimes(3);
});

it('acts only from its own page, with the second grant, and never outside the list', async () => {
  await call('post', '/home/ha/script/lamp', own).expect(200);
  await call('post', '/home/ha/script/lamp').expect(403);
  await call('get', '/home/keyboard/remote').expect(403);
  await call('get', '/home/keyboard/remote', { 'Sec-Fetch-Site': 'cross-site' }).expect(403);
  await call('get', '/home/keyboard/remote', { 'Sec-Fetch-Site': 'same-origin' }).expect(200);
  await call('post', '/home/ha/call', own).expect(403);
  await call('post', '/home/ha/script/lamp', own).send({ householdId: 'other' }).expect(403);
  current = { ...current, grants: [grant('room.view', 'home')] };
  await call('post', '/home/ha/script/lamp', own).expect(403);
  await call('get', '/home/weather').expect(200);
});

it('opens only the areas it was given, and only its own device', async () => {
  for (const path of ['/fitness/sessions/dates', '/list/plex/1']) await call('get', path).expect(403);
  await call('get', '/device/den/mix').expect(200);
  await call('put', '/device/den/mix/surface', own).expect(200);
  await call('get', '/device/attic/mix').expect(403);
  await call('put', '/device/attic/mix/surface', own).expect(403);
  current = { ...current, grants: ['fitness', 'media'].flatMap(id => [grant('room.view', id), grant('activity.record', id)]) };
  await call('get', '/fitness/sessions/dates').expect(200);
  await call('get', '/fitness/sessions/s1').expect(200);
  await call('delete', '/fitness/sessions/s1', own).expect(403);
  await call('get', '/list/plex/1').expect(200);
  await call('post', '/play/log', own).expect(200);
  await call('get', '/home/weather').expect(403);
});

it('reads an empty household as this one, and refuses any other', async () => {
  // The gym page sends `householdId: null` with every light and fan change.
  const run = body => call('post', '/home/ha/script/lamp', own).send(body);
  await run({ householdId: null }).expect(200);
  for (const field of ['householdId', 'household', 'homeId', 'hid']) {
    for (const value of ['other', '', 0, ['home']]) await run({ [field]: value }).expect(403);
  }
  await call('post', '/home/ha/script/lamp?household=other', own).send({ householdId: null }).expect(403);
});

it('lets a screen that may only show things control itself, and nothing in its areas', async () => {
  current = { ...current, grants: [grant('room.view', 'home')] };
  await call('put', '/device/den/mix/surface', own).expect(200);
  await call('put', '/device/den/mix', own).expect(200);
  await call('get', '/device/den/off', { 'Sec-Fetch-Site': 'same-origin' }).expect(200);
  await call('get', '/device/den/screen/on', { 'Sec-Fetch-Site': 'same-origin' }).expect(200);
  // It fits the same path pattern, and is refused where the route is selected.
  await call('get', '/device/den/screen/toggle', { 'Sec-Fetch-Site': 'same-origin' }).expect(403);
  await call('put', '/device/tv/mix/surface', own).expect(403);
  await call('post', '/home/ha/script/lamp', own).expect(403);
  await call('put', '/device/den/mix/surface').expect(403);
});

it('lets a screen control itself, whatever its areas, and no other screen', async () => {
  const same = { 'Sec-Fetch-Site': 'same-origin' };
  await call('get', '/shutdown/status?target=den').expect(200);
  await call('get', '/device/den/off', same).expect(200);
  await call('put', '/device/den/mix', own).expect(200);
  await call('post', '/device/den/session/item-action/op1/claim', own).expect(200);
  await call('post', '/system/boot-error', own).expect(200);
  await call('post', '/client-log', own).send({ events: [{ event: 'app.started' }] }).expect(200);
  await call('post', '/client-log').send({ events: [] }).expect(403);
  ran.mockClear();
  await call('get', '/device/den/off', { 'Sec-Fetch-Site': 'cross-site' }).expect(403);
  await call('get', '/device/attic/off', same).expect(403);
  await call('put', '/device/attic/mix', own).expect(403);
  await call('post', '/device/attic/session/item-action/op1/claim', own).expect(403);
  await call('get', '/device/den/on', same).expect(403);
  await call('post', '/device/den/load', own).expect(403);
  await call('post', '/system/reload', own).expect(403);
  await call('get', '/proxy/media/private/file.mp4').expect(403);
  expect(ran).not.toHaveBeenCalled();
});

it('opens to a Media screen all that a document reader asks for, and nothing of it to another area', async () => {
  const reads = ['/info/komga/b1', '/display/komga/b1', '/content/manifest/komga/b1', '/proxy/komga/page/b1/3?w=800'];
  current.grants = sharedScreenGrants('den', [{ id: 'media', act: true }]);
  for (const path of reads) await call('get', path).expect(200);
  await call('post', '/content/progress/komga/b1', own).send({ seconds: 3, duration: 128 }).expect(200);
  // Looking only: the pages open and no place is saved.
  current.grants = sharedScreenGrants('den', [{ id: 'media', act: false }]);
  for (const path of reads) await call('get', path).expect(200);
  await call('post', '/content/progress/komga/b1', own).send({ seconds: 3, duration: 128 }).expect(403);
  current.grants = sharedScreenGrants('den', [{ id: 'home', act: true }]);
  for (const path of reads) await call('get', path).expect(403);
});

it('lets the piano manage its own picture like any paired screen', async () => {
  const same = { 'Sec-Fetch-Site': 'same-origin' };
  current.grants = sharedScreenGrants('den', [{ id: 'piano', act: true }, { id: 'media', act: true }]);
  for (const path of ['/device/den', '/device/den/screen/override']) await call('get', path, same).expect(200, { screen: 'den' });
  for (const state of ['on', 'off']) await call('get', '/device/den/screen/' + state, same).expect(200, { screen: 'den' });
  for (const method of ['post', 'delete']) await call(method, '/device/den/screen/override', own).expect(200);
  await call('get', '/prewarm/one-time', same).expect(200);
  ran.mockClear();
  for (const path of ['/device/attic', '/device/attic/screen/override', '/device/attic/screen/off']) await call('get', path, same).expect(403);
  for (const method of ['post', 'delete']) {
    await call(method, '/device/attic/screen/override', own).expect(403);
    await call(method, '/device/den/screen/override').expect(403);
  }
  current.grants = sharedScreenGrants('den', [{ id: 'piano', act: true }]);
  await call('get', '/prewarm/one-time', same).expect(403);
  expect(ran).not.toHaveBeenCalled();
});

describe('beside everyone else at the station\'s address', () => {
  it('opens the same list at whatever name the station answers, and lets a person sign in', async () => {
    await call('get', '/home/weather', { Host: 'house.example' }).expect(200, { screen: 'den' });
    await call('post', '/home/ha/script/lamp', { Host: 'house.example', Origin: 'https://house.example' }).expect(200);
    await call('post', '/home/ha/script/lamp', { Host: 'house.example', Origin: origin }).expect(403);
    await call('get', '/auth/context').expect(200, {});
  });

  it('is nobody without a working pairing or over plain HTTP', async () => {
    await call('get', '/home/weather', { 'X-Forwarded-Proto': 'http' }).expect(refused);
    await call('get', '/home/weather', { Cookie: '' }).expect(refused);
    await call('get', '/home/weather', { Cookie: '__Host-dayside_station=a; __Host-dayside_station=b' }).expect(refused);
    current = null;
    await call('get', '/home/weather').expect(refused);
    expect(ran).not.toHaveBeenCalled();
  });

  it('gives a signed-in person nothing from the screen they sit at', async () => {
    person = { sub: 'pat' };
    await call('get', '/home/weather').expect(refused);
    await call('post', '/home/ha/script/lamp', own).expect(refused);
    expect(ran).not.toHaveBeenCalled();
  });
});

it('stops a screen that was revoked, changed or re-paired after it was let in', async () => {
  const station = current;
  for (const change of [null, { ...station, grants: [] }, { ...station, version: 2 }, { ...station, id: 'attic' }, { ...station, credentialId: 'other' }]) {
    current = station;
    atHandler = () => { current = change; };
    await call('get', '/home/weather').expect(403);
  }
  current = station;
  atHandler = () => { throw new Error('store unavailable'); };
  await call('get', '/home/weather').expect(500);
  expect(ran).not.toHaveBeenCalled();
});

it('lets a child pick a name at the piano and at school, but only someone of this household', async () => {
  current = { ...current, grants: ['piano', 'school'].flatMap(id => [grant('room.view', id), grant('activity.record', id)]) };
  for (const person of ['pat', 'patrick', 'guest']) await call('get', `/piano/users/${person}/progress`).expect(200);
  await call('put', '/piano/users/pat/preferences', own).send({ metronome: true }).expect(200);
  await call('get', '/school/report?learnerId=pat').expect(200);
  await call('post', '/school/self-service/act', own).send({ learnerId: 'pat' }).expect(200);
  for (const person of ['stranger', 'gone', '%E0%A4%A', 'pat%2F..']) {
    expect([400, 403]).toContain((await call('get', `/piano/users/${person}/progress`)).status);
  }
  await call('get', '/school/report?learnerId=stranger').expect(403);
  await call('get', '/school/report?learnerId=pat&learnerId=stranger').expect(403);
  await call('post', '/school/self-service/act', own).send({ learnerId: 'stranger' }).expect(403);
  await call('put', '/piano/users/pat/preferences', own).send({ userId: 'stranger' }).expect(403);
  // What children may do, and who decides it, stays with a parent or teacher.
  await call('put', '/piano/users/pat/program-assignments', own).expect(403);
  for (const path of ['/school/teacher/today', '/school/teacher/day?learnerId=pat', '/economy/users/pat/wallet']) await call('get', path).expect(403);
  // The wall board has its own reads for the little it draws.
  for (const path of ['/school/status-board/day', '/school/status-board/coins']) {
    await call('get', path + '?learnerId=pat').expect(200);
    await call('get', path + '?learnerId=stranger').expect(403);
  }
  await call('put', '/school/calendar', own).expect(403);
  current = { ...current, grants: [grant('room.view', 'piano')] };
  await call('get', '/piano/users/pat/progress').expect(200);
  await call('put', '/piano/users/pat/preferences', own).expect(403);
  await call('get', '/school/report?learnerId=pat').expect(403);
});

it('opens a child\'s bank page at school only, for people of this household, and spends nothing', async () => {
  const at = area => { current = { ...current, grants: [grant('room.view', area), grant('activity.record', area)] }; };
  at('school');
  await call('get', '/economy/users/patrick/bank').expect(200);
  for (const id of ['gone', 'stranger']) await call('get', `/economy/users/${id}/bank`).expect(403);
  await call('get', '/economy/users/patrick/wallet').expect(403);
  for (const area of ['home', 'media', 'piano', 'fitness']) {
    at(area);
    await call('get', '/economy/users/patrick/bank').expect(403);
  }
  const reads = sharedScreenOperations().filter(row => row.path.startsWith('/economy/'));
  expect(reads.filter(row => row.path === '/economy/events').map(row => `${row.area} ${row.method}`).sort())
    .toEqual(['emulator', 'fitness', 'piano', 'school'].flatMap(area => [area + ' GET', area + ' HEAD']));
  expect(reads.filter(row => row.path !== '/economy/events').map(row => `${row.method} ${row.path}`))
    .toEqual(['GET /economy/users/:userId/bank']);
});

it('plays console games, for people of this household and as itself', async () => {
  current = { ...current, grants: [grant('room.view', 'emulator')] };
  await call('get', '/emulator/library').expect(200);
  await call('get', '/emulator/handheld').expect(200);
  await call('get', '/emulator/handheld/presentation/runner').expect(200);
  await call('get', '/arcade-bluetooth/den').expect(200);
  await call('get', '/arcade-bluetooth/attic').expect(403);
  const save = user => call('put', `/emulator/checkpoint/nes/one?user=${user}`, own).send({});
  const report = body => call('post', '/arcade-game-sessions/observations', own).send(body);
  await save('pat').expect(403);
  await report({ deviceId: 'den' }).expect(403);
  await call('post', '/emulator/effects/dusk', own).expect(403);
  current = { ...current, grants: [grant('room.view', 'emulator'), grant('activity.record', 'emulator')] };
  await save('pat').expect(200);
  await save('stranger').expect(403);
  await call('put', '/emulator/checkpoint/nes/one?user=pat').expect(403);
  await call('get', '/emulator/saves/nes/one', { 'Sec-Fetch-Site': 'same-origin' }).expect(200);
  await report({ deviceId: 'den', userId: 'pat' }).expect(200);
  await report({ deviceId: 'attic', userId: 'pat' }).expect(403);
  await report({ deviceId: 'den', userId: 'stranger' }).expect(403);
  await call('post', '/emulator/effects/dusk', own).expect(200, { screen: 'den' });
  await call('post', '/emulator/effects/dusk').expect(403);
  // Pairing mode for the whole box, and handing out play time, need a parent.
  await call('post', '/emulator/bt/pair', own).expect(403);
  await call('post', '/arcade-game-sessions/grants', own).expect(403);
});

it('hosts a party game only where people may use it', async () => {
  const same = { 'Sec-Fetch-Site': 'same-origin' };
  current = { ...current, grants: [grant('room.view', 'party-games')] };
  await call('get', '/gaming/media/pack/bell.mp3').expect(200);
  await call('get', '/gaming/environments/party-games/profile').expect(200);
  await call('get', '/gaming/sessions/s1', same).expect(403);
  await call('post', '/gaming/sessions', own).expect(403);
  current = { ...current, grants: [grant('room.view', 'party-games'), grant('activity.record', 'party-games')] };
  await call('get', '/gaming/environments/party-games/profile', same).expect(200);
  await call('get', '/gaming/sessions/s1', same).expect(200);
  await call('get', '/gaming/sessions/s1').expect(403);
  await call('post', '/gaming/sessions', own).expect(200);
  await call('post', '/gaming/diagnostics/sessions', own).expect(403);
});

it('files a play for a named person only from a screen that may act at the piano', async () => {
  // A play that names somebody can finish their piano lesson, and that pays.
  const media = [grant('room.view', 'media'), grant('activity.record', 'media')];
  const log = body => call('post', '/play/log', own).send({ type: 'plex', assetId: 'plex:1', percent: 95, ...body });
  current = { ...current, grants: media };
  await log({}).expect(200);
  await log({ userId: '' }).expect(200);
  await log({ userId: 'pat' }).expect(403);
  current = { ...current, grants: [...media, grant('room.view', 'piano')] };
  await log({ userId: 'pat' }).expect(403);
  current = { ...current, grants: [...media, grant('room.view', 'piano'), grant('activity.record', 'piano')] };
  await log({ userId: 'pat' }).expect(200);
  await log({ userId: 'guest' }).expect(200);
  await log({ userId: 'stranger' }).expect(403);
  await log({ userId: ['pat', 'stranger'] }).expect(403);
  await log({ userId: { toString: 'pat' } }).expect(403);
});

it('refuses a deny grant and a caller with a second identity', async () => {
  current = { ...current, grants: [{ ...grant('room.view', 'home'), effect: 'deny' }] };
  await call('get', '/home/weather').expect(403);
  current = { ...current, grants: [grant('room.view', 'home')] };
  await call('get', '/home/weather', { Authorization: 'Bearer other' }).expect(403);
});

it('lists only operations that have a permission, and none that are personal or administrative', () => {
  expect(SHARED_SCREEN_AREAS).toEqual(['media', 'home', 'fitness', 'piano', 'school', 'emulator', 'party-games']);
  for (const { method, operation } of sharedScreenOperations()) {
    const policy = policyForHttp(method, operation.split(' ')[1]);
    expect(policy, operation).toBeTruthy();
    // It only writes a log line. The rest of its permission, such as a reload, stays closed.
    if (operation === 'POST /api/v1/system/boot-error') continue;
    // Whose saves a game has, so a player can pick theirs. For people it stays with an administrator.
    if (operation === 'GET /api/v1/emulator/saves/:system/:gameId') continue;
    // The owner opened a child's bank page on the school screen (2026-12-25). It only reads.
    if (operation === 'GET /api/v1/economy/users/:userId/bank') continue;
    expect(policy.id, operation).not.toMatch(/^(finance|economy|health|life|lifelog|triage|feed|notes|journalist|admin|access|installation(?!\.(?:config|shutdown)\.read)|agents|nutrition)\b/);
    expect(policy.id, operation).not.toMatch(/teacher|\.manage\./);
  }
  const all = SHARED_SCREEN_AREAS.flatMap(id => [grant('room.view', id), grant('activity.record', id)]);
  const paths = (method, path) => sharedScreenMatches({ method, path, screenId: 'a.b', grants: all }).length;
  expect(paths('GET', '/device/a.b')).toBe(1);
  expect(paths('GET', '/device/aXb')).toBe(0);
  expect(paths('GET', '/config/player')).toBe(1);
  expect(paths('GET', '/config/status')).toBe(0);
});

it('gives a paired screen its chosen areas and its own record, nothing else', () => {
  const grants = sharedScreenGrants('den', [{ id: 'home', act: false }, { id: 'fitness', act: true }]);
  expect(grants.map(row => [row.action, row.resource.type, row.resource.id])).toEqual([
    ['device.read', 'device', 'den'], ['device.write', 'device', 'den'], ['room.view', 'app', 'home'],
    ['room.view', 'app', 'fitness'], ['activity.record', 'app', 'fitness']]);
  expect(grants.every(row => row.scope === 'resource' && row.grantee.id === 'den')).toBe(true);
  expect(sharedScreenAreas(grants)).toEqual([{ id: 'home', act: false }, { id: 'fitness', act: true }]);
});
