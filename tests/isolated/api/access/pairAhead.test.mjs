// @vitest-environment node
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import request from 'supertest';
import { beforeEach, expect, it, onTestFinished } from 'vitest';
import { createPairAhead } from '#composition/access/pairAhead.mjs';
import { arrivesFromHome } from '#system/http/homeArrival.mjs';
import { createEconomyRouter } from '../../../../__app_modules/money/economy/server/api/economy.mjs';
import { createPianoRouter } from '../../../../__app_modules/learning/piano/server/api/piano.mjs';
import { buildPianoAttemptEvidence } from '../../../../__app_modules/learning/piano/browser/performance/attemptEvidence.js';
import { pianoCoachFixture } from '../../../_lib/pianoCoachFixture.mjs';
import { PairedPractice } from '../../../../__app_modules/learning/piano/server/application/PairedPractice.mjs';
import { stationIngress, pianoStationResolver } from '#api/middleware/screenIdentityResolver.mjs';
import { deviceResolver } from '#api/middleware/deviceResolver.mjs';
import { ScreenGrantService } from '#apps/devices/services/ScreenGrantService.mjs';
import { createDeviceRouter, stationRouter, workloadManagementRouter } from '#api/v1/routers/device.mjs';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import * as sharedScreenPolicy from '#apps/auth/sharedScreen.mjs';

const origin = 'https://station.example';
const roles = { family: { apps: ['home'] }, viewer: { apps: ['device'] }, sysadmin: { apps: ['*'] } };
const owner = { sub: 'pat', sid: 'one', roles: ['sysadmin'] };
let app, ahead, restarted, user, networkRoles, now, logged;
const logger = Object.fromEntries(['info', 'warn', 'error'].map(level => [level, (event, data) => logged.push([level, event, data])]));

beforeEach(() => {
  const root = mkdtempSync(join(tmpdir(), 'dayside-pair-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  now = 1_800_000_000_000;
  user = owner;
  networkRoles = [];
  logged = [];
  const configService = { getDataDir: () => root, getDefaultHouseholdId: () => 'home', getHouseholdPath: (path = '') => join(root, 'household', path),
    getUserDir: id => join(root, 'users', id) };
  restarted = (sealWith, more) => createPairAhead({ dataService: new DataService({ configService }), householdId: 'home', clock: () => now, roles, sealWith, logger, ...more });
  ahead = restarted('the station secret');
  app = express();
  app.set('trust proxy', 'loopback');
  app.use(express.json(), (req, _res, next) => { req.householdId = 'home'; req.user = user; req.roles = networkRoles; next(); });
  app.use('/station', stationIngress(), stationRouter(ahead.registry));
  app.use('/manage', workloadManagementRouter(ahead.registry, { sharedScreen: sharedScreenPolicy, ahead: true, identify: ahead.identify,
    screensFor: () => [{ id: 'den', name: 'Den TV' }], logger }));
});
const station = (path, body, headers = {}) => request(app).post('/station/' + path)
  .set({ Host: 'station.example', 'X-Forwarded-Proto': 'https', Origin: origin, ...headers }).send(body);
const manage = (path, body = {}) => request(app).post('/manage/' + path).send(body);

function newScreen() {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const key = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  return { ask: async () => (await station('pair', { publicKey: key }).expect(200)).body,
    async open(credentialId, more = {}, headers = {}) {
      const { body: { challenge } } = await station('challenge', { credentialId });
      return challenge ? station('session', { challenge, signature: sign('sha256', Buffer.from(challenge), privateKey).toString('base64'), ...more }, headers) : null;
    } };
}

it('pairs, changes and removes a screen while enforcement is off', async () => {
  const den = newScreen();
  const { code } = await den.ask();
  const areas = [{ id: 'home', act: false }];
  await manage('pair', { screenId: 'den', code, areas }).expect(200);
  const { credentialId } = (await den.ask()).paired;
  const { body: session } = await (await den.open(credentialId));
  expect(await ahead.registry.verifyStation(session.credential, 'home')).toMatchObject({ id: 'den', kind: 'device' });
  const { body } = await manage('screens').expect(200);
  expect(body).toMatchObject({ ahead: true, screens: [{ id: 'den', paired: true, version: 1, areas }] });
  await manage('areas', { screenId: 'den', expectedVersion: 1, areas: [{ id: 'media', act: true }] }).expect(200);
  await manage('revoke', { credentialId, expectedVersion: 2 }).expect(200);
  expect(await den.open(credentialId)).toBeNull();
});

it('tells an administrator how a screen was paired and where its key is, and nothing secret', async () => {
  const den = newScreen();
  const { code } = await den.ask();
  await manage('pair', { screenId: 'den', code, areas: [{ id: 'home', act: false }] }).expect(200);
  const { credentialId } = (await den.ask()).paired;
  const read = async () => (await manage('screens').expect(200)).body.screens[0];
  const pairing = { at: now, how: 'code' };
  expect(await read()).toMatchObject({ pairing, signedIn: null, keyFingerprint: expect.stringMatching(/^[a-f0-9]{16}$/) });
  for (const [agent, more, keeper] of [['Dalvik/2.1.0 (Linux)', {}, 'android'], ['node', {}, 'terminal'], ['Mozilla/5.0 (X11; Linux x86_64) Chrome/1 DaysideTerminal/1', {}, 'terminal'], ['Mozilla/5.0', { browser: true }, 'browser'],
    ['other', { keeper: 'android' }, null]]) {
    now += 1000;
    await den.open(credentialId, more, { 'User-Agent': agent });
    expect((await read()).signedIn).toEqual({ at: now, keeper });
  }
  // Changing what it may show is not a new pairing.
  await manage('areas', { screenId: 'den', expectedVersion: 1, areas: [{ id: 'media', act: true }] }).expect(200);
  expect(await read()).toMatchObject({ version: 2, pairing });
  // A replacement has not signed in yet.
  const other = newScreen();
  await manage('pair', { screenId: 'den', code: (await other.ask()).code, areas: [{ id: 'home', act: false }] }).expect(200);
  expect(await read()).toMatchObject({ pairing: { at: now, how: 'code' }, signedIn: null });
});

it('keeps a screen signed in over a server restart, and nothing longer than its five minutes', async () => {
  const den = newScreen();
  const { code } = await den.ask();
  await manage('pair', { screenId: 'den', code, areas: [{ id: 'home', act: false }] }).expect(200);
  const { credentialId } = (await den.ask()).paired;
  const { credential } = (await den.open(credentialId)).body;
  const after = restarted('the station secret').registry;
  expect(await after.verifyStation(credential, 'home')).toMatchObject({ id: 'den' });

  // Another secret, another household, or one changed letter anywhere.
  expect(await restarted('another secret').registry.verifyStation(credential, 'home')).toBeNull();
  expect(await restarted(null).registry.verifyStation(credential, 'home')).toBeNull();
  expect(await after.verifyStation(credential, 'other')).toBeNull();
  for (const at of [6, 40, credential.length - 1]) {
    const letter = credential[at] === 'A' ? 'B' : 'A';
    expect(await after.verifyStation(credential.slice(0, at) + letter + credential.slice(at + 1), 'home')).toBeNull();
  }
  now -= 60_000;
  expect(await after.verifyStation(credential, 'home')).toBeNull();
  now += 60_000 + 299_999;
  expect(await after.verifyStation(credential, 'home')).toMatchObject({ id: 'den' });
  now += 1;
  expect(await after.verifyStation(credential, 'home')).toBeNull();

  const next = (await den.open(credentialId)).body.credential;
  await manage('revoke', { credentialId, expectedVersion: 1 }).expect(200);
  expect(await after.verifyStation(next, 'home')).toBeNull();
});

it('takes only a signed-in administrator, and never the house network alone', async () => {
  const { code } = await newScreen().ask();
  const pair = () => manage('pair', { screenId: 'den', code, areas: [{ id: 'home', act: true }] });
  networkRoles = ['sysadmin'];
  for (const caller of [undefined, { ...owner, roles: ['family'] }, { ...owner, roles: [] }, { ...owner, sid: null }]) {
    user = caller;
    await pair().expect(403);
    await manage('screens').expect(403);
  }
  user = owner;
  await pair().expect(200);
  // The areas of a paired screen are changed by an administrator's sign-in too, and by nothing less.
  const change = () => manage('areas', { screenId: 'den', expectedVersion: 1, areas: [{ id: 'media', act: true }] });
  for (const caller of [undefined, { ...owner, roles: ['family'] }, { ...owner, roles: [] }, { ...owner, sid: null }]) {
    user = caller;
    await change().expect(403);
  }
  user = owner;
  expect((await manage('screens').expect(200)).body.screens[0]).toMatchObject({ version: 1, areas: [{ id: 'home', act: true }] });
  await change().expect(200);
});

it('logs the first sign-in, each refusal once, and a change that failed, with no code or key', async () => {
  const den = newScreen();
  const { code } = await den.ask();
  await den.ask();
  await manage('pair', { screenId: 'den', code: 'ZZZZZZZZ', areas: [{ id: 'home', act: false }] }).expect(404);
  await manage('pair', { screenId: 'den', code, areas: [{ id: 'home', act: false }] }).expect(200);
  const { credentialId } = (await den.ask()).paired;
  await den.open(credentialId);
  await den.open(credentialId);
  await newScreen().open(credentialId);
  await manage('revoke', { credentialId, expectedVersion: 1 }).expect(200);
  await den.open(credentialId);
  await den.open(credentialId);
  await den.open('screen.nobody');
  expect(logged.map(([level, event, data]) => [level, event, data.reason ?? data.action ?? null])).toEqual([
    ['info', 'access.station.code_shown', null], ['warn', 'access.station.change_failed', 'pair'], ['info', 'access.credential.paired', null],
    ['info', 'access.station.signed_in', null], ['warn', 'access.station.refused', 'proof'], ['info', 'access.credential.revoked', null],
    ['warn', 'access.station.refused', 'removed'], ['warn', 'access.station.refused', 'unknown']]);
  expect(JSON.stringify(logged)).not.toContain(code);
});

it('manages no other credential, and pairs only from its own page over HTTPS', async () => {
  for (const path of ['issue', 'rotate', 'metadata', 'bindOwner']) await manage(path, { credentialId: 'x' }).expect(404);
  await station('pair', { publicKey: 'x' }, { Host: 'home.example' }).expect(403);
  await station('pair', { publicKey: 'x' }, { 'X-Forwarded-Proto': 'http' }).expect(403);
});

it('a signed-in administrator reads the named screens, with their controls, and reports nothing', async () => {
  const rollout = { canPublish: (household, id) => household === 'home' && id === 'tv', canRead: () => false };
  const ask = async (more = {}, id = 'tv') => {
    const headers = more.headers ?? {};
    const req = { method: 'GET', householdId: 'home', roles: ['sysadmin'], user: { ...owner, hid: 'home' }, activityRollout: rollout,
      get: name => headers[name], ...more };
    await new Promise(resolve => { ahead.activities()(req, {}, resolve); });
    return req.activityAccess(id);
  };
  const reader = await ask();
  expect(reader.canControl('any')).toBe(true);
  expect(reader.canView({}, { privacy: 'household' })).toBe(true);
  expect(reader.canView({}, { privacy: 'personal' })).toBe(false);
  expect(await ask({}, undefined)).not.toBeNull(); // the whole fleet; each screen in it is asked for by name
  expect(await ask({}, 'unlisted')).toBeNull();
  const refused = [{ method: 'POST' }, { user: undefined }, { user: { ...owner, sid: null } }, { user: { ...owner, hid: 'other' } },
    // The network's own administrator role, and an account that may use devices, are not enough.
    { user: { ...owner, roles: ['viewer'] } }, { user: { ...owner, roles: [] } },
    { roles: ['family'] }, { roles: [] }, { householdId: 'other' }, { screen: { id: 'tv' } }, { headers: { 'Sec-Fetch-Site': 'cross-site' } }];
  for (const more of refused) expect(await ask(more)).toBeNull();
});

it('binds the piano grant to a current station cookie before enforcement', async () => {
  const den = newScreen();
  const { code } = await den.ask();
  await manage('pair', { screenId: 'den', code, areas: [{ id: 'piano', act: true }] }).expect(200);
  const { credentialId } = (await den.ask()).paired;
  const { body: session } = await den.open(credentialId);
  const screenPairs = { answer: () => ({ ready: true, lead: true, other: 'desk', epoch: 'boot', revision: 1 }) };
  const screenGrants = new ScreenGrantService({ householdId: 'home', answer: screenPairs.answer,
    clock: { epoch: () => now, elapsed: () => now } });
  screenGrants.changeOwner('den', 'den');
  app.use('/device', createDeviceRouter({ screenPairs, screenGrants, pagesScreen: ahead.pagesScreen }));
  now += 24000;
  user = null;
  const headers = { Host: 'station.example', 'X-Forwarded-Proto': 'https', Origin: origin,
    Cookie: '__Host-dayside_station=' + session.credential };
  const post = (id, more = {}) => request(app).post('/device/' + id + '/piano/grant')
    .set({ ...headers, ...more }).send({ op: 'claim', instanceId: 'page' });
  await post('desk').expect(403);
  await post('den', { Origin: 'https://elsewhere.example' }).expect(403);
  await post('den', { Cookie: '__Host-dayside_station=invalid' }).expect(403);
  const { body: grant } = await post('den').expect(200);
  const pairedPractice = new PairedPractice({
    current: authority => screenGrants.current(authority), contactFor: id => screenGrants.contactFor(id),
    store: { load: () => ({ sequence: 0, checkpoint: null }) }, studyDay: () => '2026-12-27',
  });
  app.use('/piano', createPianoRouter({ pianoContainer: {}, producerRecords: {}, idFactory: () => 'id',
    pairedPractice, pianoStation: pianoStationResolver(ahead.pagesScreen, sharedScreenPolicy.sharedScreenAreas) }));
  const get = more => request(app).get('/piano/paired-practice').set({ ...headers, 'X-Piano-Instance': 'page',
    'X-Piano-Generation': grant.generation, 'X-Piano-Session': grant.sessionId, ...more });
  expect((await get().expect(200)).body).toMatchObject({ checkpoint: null, sequence: 0 });
  await get({ Cookie: '', 'X-Dayside-Device': 'fleet:den' }).expect(403);
  await get({ Origin: 'https://elsewhere.example' }).expect(403);
  now += 24000;
  await get().expect(409);
});

it('takes a lesson result from the paired piano tablet under its own name, before enforcement', async () => {
  const paired = async (screenId, area) => {
    const screen = newScreen();
    const { code } = await screen.ask();
    await manage('pair', { screenId, code, areas: [area] }).expect(200);
    const { body } = await screen.open((await screen.ask()).paired.credentialId);
    return '__Host-dayside_station=' + body.credential;
  };
  const den = await paired('den', { id: 'piano', act: true });
  user = null;
  networkRoles = ['kiosk'];
  const saved = [];
  app.use('/piano', deviceResolver(), createPianoRouter({ pianoContainer: { studioDatastore: { isKnownUser: id => id === 'learner' } }, producerRecords: {}, idFactory: () => 'id', logger,
    pianoAttemptStore: { save: (id, attempt) => { saved.push([id, attempt.attempt_id]); return { ...attempt, user_id: id }; } },
    pairFor: () => null, pianoStation: pianoStationResolver(ahead.pagesScreen, sharedScreenPolicy.sharedScreenAreas) }));
  const take = buildPianoAttemptEvidence({ result: { ...pianoCoachFixture().outcome('unused').event.result, rubric: { id: 'piano-assessment-v2' }, verdict: { passed: true, score: 1 } }, attemptId: 'one', activityId: 'learn:song:notes',
    kind: 'score', purpose: 'practice', prompt: { exercise_id: 'song' }, context: { surface: 'sheet-music-learn' } });
  const write = (cookie, device, more = {}) => request(app).post('/piano/users/learner/attempts')
    .set({ Host: 'station.example', 'X-Forwarded-Proto': 'https', Origin: origin, ...(cookie && { Cookie: cookie }), 'X-Dayside-Device': device, ...more })
    .send(take);
  const refused = async (...ask) => expect((await write(...ask).expect(403)).body).toEqual({ error: 'Piano writer required' });
  await refused(den, 'browser:a1b2c3d4e5f60718'); // what the tablet's page called itself until 2026-12-29
  await refused(null, 'fleet:den'); // only says so
  await refused(den, 'fleet:hall');
  await refused(den, 'fleet:den', { Origin: 'https://elsewhere.example' });
  expect(saved).toEqual([]);
  // The same take, sent again under the right name.
  const answer = await write(den, 'fleet:den');
  expect([answer.status, answer.body.details]).toEqual([201, undefined]);
  expect(saved).toEqual([['learner', 'one']]);
});

it('saves a take from any page at home before enforcement, whatever it calls itself', async () => {
  let home = true;
  const open = restarted('the station secret', {
    fromHome: () => home, isDeclaredScreen: id => id === 'den' });
  user = null;
  networkRoles = ['kiosk'];
  const saved = [];
  app.use('/piano', deviceResolver(), open.home(), createPianoRouter({ pianoContainer: { studioDatastore: { isKnownUser: id => id === 'learner' } }, producerRecords: {}, idFactory: () => 'id', logger,
    pianoAttemptStore: { save: (id, attempt) => { saved.push(attempt.attempt_id); return { ...attempt, user_id: id }; } },
    pairFor: () => null, pianoStation: pianoStationResolver(open.screenOf, sharedScreenPolicy.sharedScreenAreas) }));
  const write = (attemptId, headers = {}) => request(app).post('/piano/users/learner/attempts')
    .set({ Host: 'station.example', 'X-Forwarded-Proto': 'https', Origin: origin, ...headers })
    .send(buildPianoAttemptEvidence({ result: { ...pianoCoachFixture().outcome('unused').event.result, rubric: { id: 'piano-assessment-v2' }, verdict: { passed: true, score: 1 } }, attemptId, activityId: 'learn:song:notes',
      kind: 'score', purpose: 'practice', prompt: { exercise_id: 'song' }, context: { surface: 'sheet-music-learn' } }));
  await write('named', { 'X-Dayside-Device': 'fleet:den' }).expect(201);
  await write('browser', { 'X-Dayside-Device': 'browser:a1b2c3d4e5f60718' }).expect(201);
  await write('unnamed').expect(201);
  user = { sub: 'parent', sid: 'two', roles: ['family'] };
  await write('signed-in').expect(201);
  user = null;
  await write('elsewhere', { 'Sec-Fetch-Site': 'cross-site' }).expect(403);
  home = false;
  await write('outside', { 'X-Dayside-Device': 'fleet:den' }).expect(403);
  expect(saved).toEqual(['named', 'browser', 'unnamed', 'signed-in']);
});

it('says who is at home for a live connection too: by address, or by the screen’s own key from anywhere', async () => {
  const at = restarted('the station secret', { fromHome: req => arrivesFromHome(req, { gateways: ['172.18.0.1'] }) });
  const den = newScreen();
  await manage('pair', { screenId: 'den', code: (await den.ask()).code, areas: [{ id: 'home', act: false }] }).expect(200);
  const { credentialId } = (await den.ask()).paired;
  const { body: { credential } } = await (await den.open(credentialId));
  const ask = (headers, remoteAddress = '172.18.0.109') => at.homeSocket({ headers, socket: { remoteAddress } });
  const page = { host: 'station.example', origin, 'x-forwarded-proto': 'https' };
  expect(await ask({ ...page, 'x-forwarded-for': '192.168.1.20' })).toBe(true);
  expect(await ask(page, '192.168.1.20')).toBe(false); // A proxy that names nobody.
  expect(await ask({ host: 'station.example', origin }, '192.168.1.20')).toBe(true);
  expect(await ask({ ...page, 'x-forwarded-for': '172.18.0.1' })).toBe(false);
  const outside = { ...page, 'x-forwarded-for': '203.0.113.9', 'cf-connecting-ip': '203.0.113.9' };
  expect(await ask(outside)).toBe(false);
  expect(await ask({ ...outside, cookie: '__Host-dayside_station=' + credential })).toBe(true);
  expect(await ask({ ...outside, cookie: '__Host-dayside_station=made-up' })).toBe(false);
  expect(await ask({ ...outside, origin: 'https://elsewhere.example', cookie: '__Host-dayside_station=' + credential })).toBe(false);
});

it('refuses a paired screen no reward read in Warn, and an unproven page from outside every one', async () => {
  const den = newScreen();
  const { code } = await den.ask();
  await manage('pair', { screenId: 'den', code, areas: [{ id: 'piano', act: false }] }).expect(200);
  const { credentialId } = (await den.ask()).paired;
  const { body: session } = await den.open(credentialId);
  user = null;
  const atHome = restarted('the station secret', { fromHome: req => req.get('X-Test-Home') === 'yes' });
  app.use(deviceResolver(), atHome.home());
  app.use((req, res, next) => { req.accessEnforced = false; next(); });
  let seen;
  app.use('/economy', createEconomyRouter({ economyService: {}, displayLearners: () => ['pat'], bankService: { bank: () => ({ mode: 'off' }), pianoPass: () => ({ pass: {} }) },
    rewardEvents: { read: ({ scope }) => { seen = scope; return { events: [] }; } } }));
  const read = (area = 'piano', method = 'get') => request(app)[method]('/economy/events?context=' + area)
    .set({ Host: 'station.example', 'X-Forwarded-Proto': 'https' });
  const bank = () => request(app).get('/economy/users/pat/bank').set({ Host: 'station.example', 'X-Forwarded-Proto': 'https' });
  const cookie = '__Host-dayside_station=' + session.credential;
  await read().expect(401);
  await read().set('X-Test-Home', 'yes').expect(200);
  // At home, while the rules only warn, being paired refuses nothing: neither another area nor the bank.
  await read('fitness').set({ 'X-Test-Home': 'yes', Cookie: cookie }).expect(200);
  expect(seen).toMatchObject({ screen: null, contexts: ['fitness'] });
  await read().set({ 'X-Test-Home': 'yes', Cookie: cookie }).expect(200);
  expect(seen).toMatchObject({ screen: 'den', contexts: ['piano'] });
  await bank().set({ 'X-Test-Home': 'yes', Cookie: cookie }).expect(200);
  // The key proves it for a screen that comes in from outside.
  await bank().set('Cookie', cookie).expect(200);
  await bank().set('Cookie', '__Host-dayside_station=made-up').expect(401);
  // An app page in the paired browser sends the browser's own id. Another screen's name is still not believed.
  await read('fitness').set({ 'X-Dayside-Device': 'browser:one', Cookie: cookie }).expect(200);
  await read('fitness').set({ 'X-Dayside-Device': 'browser:one' }).expect(401);
  await read('fitness').set({ 'X-Dayside-Device': 'fleet:other', Cookie: cookie }).expect(401);
  await read().set('X-Dayside-Device', 'fleet:den').expect(401);
  await read().set('Cookie', cookie).expect(200);
  expect(seen).toMatchObject({ screen: 'den', contexts: ['piano'], subjects: ['pat'],
    fields: ['identity', 'silver', 'standings', 'progress'] });
  await read('piano', 'head').set('Cookie', cookie).expect(200);
  await read('fitness').set('Cookie', cookie).expect(200);
  expect(seen).toMatchObject({ screen: null, contexts: ['fitness'] });
  // The piano game pass asks for the piano's area itself. A screen without that area reads it as a page at home.
  const pass = (key = cookie) => bank().query({ pass: 'piano.games' }).set('Cookie', key);
  await pass().expect(200, { pass: {} });
  user = owner;
  await manage('areas', { screenId: 'den', expectedVersion: 1, areas: [{ id: 'fitness', act: false }] }).expect(200);
  user = null;
  await pass('__Host-dayside_station=' + (await den.open(credentialId)).body.credential).expect(200, { pass: {} });
  user = owner;
  await manage('revoke', { credentialId, expectedVersion: 2 }).expect(200);
  user = null;
  await read().set('Cookie', cookie).expect(401);
  await read().set({ 'X-Test-Home': 'yes', Cookie: cookie }).expect(200);
});
