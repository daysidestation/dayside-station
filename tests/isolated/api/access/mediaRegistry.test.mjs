import express from 'express';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMediaRouter } from '../../../../__app_modules/media/media/server/api/media.mjs';
import { mediaRequestDevice } from '../../../../__app_modules/media/media/server/composition/api-runtime.mjs';
import { createPlayRouter } from '../../../../__capabilities/playback/server/api/play.mjs';
import { RecordPlaybackProgress } from '../../../../__capabilities/playback/server/application/usecases/RecordPlaybackProgress.mjs';
import { YamlUserVideoProgressStore } from '../../../../__app_modules/learning/piano/server/adapters/YamlUserVideoProgressStore.mjs';
import { createMediaMutationRunner } from '#composition/access/householdDispatch.mjs';
import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { createPianoRouter } from '../../../../__app_modules/learning/piano/server/api/piano.mjs';
import { GetPlayableUnits } from '../../../../__app_modules/learning/piano/server/application/usecases/GetPlayableUnits.mjs';
import { withPianoRouterServices } from '../../../_lib/pianoRouterDeps.mjs';
import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';
import { AccessService } from '#apps/auth/AccessService.mjs';

import { createMediaHouseRouter, registryTarget } from '../../../../__app_modules/media/media/server/api/mediaHouse.mjs';

it('binds registry targets to the matching owner and verified request device', () => {
  const input = { householdId: 'home', ownerId: 'home', deviceId: 'browser:office', requestedId: 'browser:office' };
  expect(registryTarget(input)).toEqual({ householdId: 'home', id: 'browser:office' });
  expect(registryTarget({ ...input, requestedId: 'browser:garage' })).toBeNull();
  expect(registryTarget({ ...input, ownerId: 'east' })).toBeNull();
});

it('rejects body, header, previous-id and foreign-owner substitutions before registry access', async () => {
  const announce = vi.fn(async ({ householdId, id }) => ({ id, householdId }));
  const screenRegistry = { announce };
  const app = express();
  app.use(express.json(), (req, _res, next) => {
    req.screen = { id: 'browser:office', householdId: req.get('house') ?? 'home' };
    req.householdId = req.get('resolved') ?? 'home';
    req.playbackOwner = req.get('owner') ?? 'home';
    next();
  });
  app.use('/api/v1/media', createMediaHouseRouter({ screenRegistry }));
  const path = '/api/v1/media/screens/announce';
  await request(app).post(path).send({ id: 'browser:office' }).expect(200, { screen: { id: 'browser:office', householdId: 'home' } });
  expect(announce).toHaveBeenCalledTimes(1);
  for (const send of [
    () => request(app).post(path).send({ id: 'browser:garage' }),
    () => request(app).post(path).set('X-Dayside-Device', 'browser:garage').send({ name: 'Garage' }),
    () => request(app).post(path).send({ id: 'browser:office', previousId: 'browser:garage' }),
    () => request(app).post(path).set('house', 'east').send({ id: 'browser:office' }),
    () => request(app).post(path).set('house', 'east').set('owner', 'east').send({ id: 'browser:office' }),
    () => request(app).post(path).set('owner', 'east').send({ id: 'browser:office' }),
  ]) await send().expect(403);
  expect(announce).toHaveBeenCalledTimes(1);
});

it('derives an account browser target from the verified session and rejects client substitutions', async () => {
  const announce = vi.fn(async ({ householdId, id }) => ({ id, householdId }));
  const app = express();
  app.use(express.json(), (req, _res, next) => {
    req.householdId = 'home';
    req.playbackOwner = req.get('missing-owner') ? undefined : 'home';
    req.authIdentity = { householdId: 'home', actor: { kind: 'account', id: 'alice' }, session: { id: 'session-a' } };
    next();
  });
  app.use('/api/v1/media', createMediaHouseRouter({ screenRegistry: { announce } }));
  const expectedId = 'browser:' + createHash('sha256').update(['home', 'alice', 'session-a'].join('\0')).digest('hex').slice(0, 32);
  const path = '/api/v1/media/screens/announce';
  await request(app).post(path).set('missing-owner', 'yes').send({ id: expectedId }).expect(403);
  await request(app).post(path).send({ id: expectedId }).expect(200);
  expect(announce).toHaveBeenCalledWith(expect.objectContaining({ id: expectedId, householdId: 'home' }));
  await request(app).post(path).set('X-Dayside-Device', 'browser:spoofed').send({ name: 'Spoof' }).expect(403);
  await request(app).post(path).send({ id: 'browser:spoofed' }).expect(403);
  expect(announce).toHaveBeenCalledTimes(1);
});

it('binds each read to the resolved household before a registry, routine, suggestion or ledger lookup', async () => {
  const lookup = vi.fn(() => ({}));
  const app = express();
  app.use((req, _res, next) => {
    req.householdId = 'home';
    req.authorizePlayback = async () => ({ ok: true, ownerId: req.get('grant-owner') ?? 'home' });
    next();
  });
  app.use('/media', createMediaRouter({ createMediaQueue: vi.fn(), householdMediaMemory: { history: lookup, plays: lookup } }));
  app.use('/media', createMediaHouseRouter({ screenRegistry: { list: lookup }, screenPlayback: { startedByAll: lookup },
    routineHistory: { list: lookup }, routineCatalog: { list: lookup }, suggestions: { suggest: lookup } }));
  for (const route of ['screens', 'started-by', 'suggestions', 'routines', 'routines/history', 'household/history', 'household/plays']) {
    lookup.mockClear();
    const url = '/media/' + route;
    await request(app).get(url).query({ household: 'east' }).expect(403);
    await request(app).get(url).query({ hid: 'east' }).expect(403);
    await request(app).get(url).set('grant-owner', 'east').expect(403);
    expect(lookup).not.toHaveBeenCalled();
    await request(app).get(url).expect(200);
    expect(lookup).toHaveBeenCalledWith(expect.objectContaining({ householdId: 'home' }));
  }
});

it('authorizes own-screen edits, administration, session revocation and grant removal through the live action catalog', async () => {
  const actions = ['media.screen.edit', 'media.screen.manage', 'media.catalog.import', 'media.household.manage'];
  let grants = actions.map(action => ({ action, scope: 'household', grantee: { kind: 'role', id: 'member' }, effect: 'allow' }));
  const member = { householdId: 'home', personId: 'alice', accountId: 'alice', ageClass: 'adult', roles: ['member'], active: true, revision: 1 };
  let sessionActive = true;
  const runtime = {
    routes: { isCurrent: () => true }, sessionStore: { resolve: () => sessionActive },
    accessService: new AccessService({ catalog: createFoundationActionCatalog(), memberships: { forAccount: () => member },
      policies: { read: () => ({ householdId: 'home', grants, revision: 1 }) }, clock: () => 10, logger: {} }),
  };
  const write = vi.fn(() => ({}));
  const app = express();
  app.use(express.json(), (req, _res, next) => {
    req.householdId = 'home';
    req.authIdentity = { householdId: 'home', actor: { kind: 'account', id: 'alice' }, session: { id: 'studio' }, membership: member,
      evidence: [{ kind: 'session', expiresAt: 100 }] };
    req.authorizePlayback = async () => ({ ok: true, ownerId: 'home' });
    req.runMediaMutation = createMediaMutationRunner(req, runtime);
    next();
  });
  app.use('/media', createMediaRouter({ createMediaQueue: vi.fn(), householdMediaMemory: { addFavourite: write } }));
  app.use('/media', createMediaHouseRouter({ screenRegistry: { rename: write }, routineCatalog: { importSnapshot: write } }));
  const { body: { id } } = await request(app).get('/media/screens/self').expect(200);
  const own = () => request(app).patch('/media/screens/' + id).send({ name: 'Studio' });
  const edits = [
    () => request(app).patch('/media/screens/browser:other').send({ name: 'Other' }),
    () => request(app).put('/media/routines/catalog').send({ routines: [] }),
    () => request(app).post('/media/household/favourites').send({ id: 'plex:film' }),
  ];
  await own().expect(200);
  for (const edit of edits) await edit().expect(403);
  expect(write).toHaveBeenCalledTimes(1);
  member.roles.push('admin');
  for (const edit of edits) await edit().expect(200);
  expect(write).toHaveBeenCalledTimes(4);
  sessionActive = false;
  await own().expect(403);
  sessionActive = true;
  grants = grants.filter(g => g.action !== 'media.catalog.import');
  await edits[1]().expect(403);
  member.active = false;
  await edits[2]().expect(403);
  expect(write).toHaveBeenCalledTimes(4);
});

it('uses the normal browser API and player transport to keep two session spots and personal course records separate', async () => {
  const { houseApi } = await import('../../../../__app_modules/media/media/browser/house/houseApi.js');
  const { DaysideAPI } = await import('../../../../frontend/src/lib/api.mjs');
  const { recordPlaybackProgress } = await import('../../../../__capabilities/playback/browser/player/lib/recordPlaybackProgress.js');
  const directory = mkdtempSync(path.join(os.tmpdir(), 'media-person-progress-'));
  const configService = { getUserProfile: id => ['alice', 'bob'].includes(id), getUserDir: id => path.join(directory, id) };
  const userStore = new YamlUserVideoProgressStore({ configService, logger: {} });
  const personalRecord = vi.spyOn(userStore, 'record');
  let householdRecord = null;
  const recorder = new RecordPlaybackProgress({ contentCatalog: { resolveSource: () => null }, userVideoProgressStore: userStore,
    mediaProgressMemory: { findProgress: async () => householdRecord, saveProgress: async row => { householdRecord = row; } },
    nowTimestamp: () => '2026-10-03 12:00:00', logger: {} });
  let signedIn = 'alice';
  const registry = { announce: vi.fn(async ({ id }) => ({ id })) };
  const app = express();
  app.use(express.json(), (req, _res, next) => {
    req.householdId = 'home';
    req.authIdentity = { householdId: 'home', actor: { kind: 'account', id: signedIn }, session: { id: 'session-' + signedIn },
      membership: { personId: 'member-' + signedIn, storageKey: signedIn } };
    req.authorizePlayback = async () => ({ ok: true, ownerId: 'home', audience: 'member-' + signedIn });
    req.mediaRequestDevice = () => mediaRequestDevice(req);
    next();
  });
  app.use('/api/v1/media', createMediaRouter({ createMediaQueue: vi.fn() }));
  app.use('/api/v1/media', createMediaHouseRouter({ screenRegistry: registry }));
  app.use('/api/v1/play', createPlayRouter({ recordPlaybackProgress: recorder, logger: {} }));
  const playable = new GetPlayableUnits({
    fitnessPlayableService: { getPlayableEpisodes: async () => ({ items: [{ id: 'plex:42', plex: '42' }], info: {} }) },
    userVideoProgressStore: userStore, configProjection: { raw: () => ({}) }, logger: {},
  });
  app.use('/api/v1/piano', createPianoRouter(withPianoRouterServices({ pianoContainer: {
    isCourseServiceConfigured: () => true, getPlayableUnits: () => playable,
  }, logger: {} })));
  let lastResponse;
  vi.stubGlobal('window', { location: new URL('https://studio.test'), localStorage: { getItem: () => 'same-local-device' } });
  vi.stubGlobal('fetch', async (url, options) => {
    const destination = new URL(url);
    const call = request(app)[options.method.toLowerCase()](destination.pathname + destination.search).set(options.headers);
    lastResponse = await (options.body ? call.send(options.body) : call);
    return new Response(lastResponse.text, { status: lastResponse.status, headers: { 'Content-Type': 'application/json' } });
  });
  const beat = { type: 'plex', assetId: 'plex:42', seconds: 20, percent: 20 };
  try {
    const { id: alice } = await houseApi.selfScreen();
    await houseApi.announceScreen({ id: alice, playing: true });
    await recordPlaybackProgress(beat);
    expect(lastResponse.status).toBe(200);
    expect(personalRecord).not.toHaveBeenCalled();
    expect((await DaysideAPI('api/v1/play/log', { ...beat, userId: 'alice' })).response.userProgress.playhead).toBe(20);
    signedIn = 'bob';
    const { id: bob } = await houseApi.selfScreen();
    expect(bob).not.toBe(alice);
    await houseApi.announceScreen({ id: bob, playing: true });
    expect(registry.announce.mock.calls.map(([entry]) => entry.id)).toEqual([alice, bob]);
    const bobBeat = { ...beat, seconds: 45, percent: 45 };
    await recordPlaybackProgress(bobBeat);
    expect(lastResponse.status).toBe(200);
    expect((await DaysideAPI('api/v1/play/log', { ...bobBeat, userId: 'bob' })).response.userProgress.playhead).toBe(45);
    expect(householdRecord).toMatchObject({ playhead: 45, spots: { [alice]: { playhead: 20 }, [bob]: { playhead: 45 } } });
    const before = structuredClone(householdRecord);
    for (const selector of [{ userId: 'alice' }, { deviceId: alice }]) {
      await expect(DaysideAPI('api/v1/play/log', { ...bobBeat, ...selector })).rejects.toMatchObject({ status: 403 });
      expect(lastResponse.body).not.toHaveProperty('response');
    }
    const course = 'api/v1/piano/courses/42/playable';
    expect((await DaysideAPI(course + '?userId=bob')).items[0].userPlayhead).toBe(45);
    await expect(DaysideAPI(course + '?userId=alice')).rejects.toMatchObject({ status: 403 });
    signedIn = 'alice';
    expect((await DaysideAPI(course + '?userId=alice')).items[0].userPlayhead).toBe(20);
    await expect(DaysideAPI(course + '?userId=bob')).rejects.toMatchObject({ status: 403 });
    expect((await DaysideAPI(course + '?userId=guest')).items[0].userPlayhead).toBeUndefined();
    expect(personalRecord.mock.calls.map(([entry]) => entry.userId)).toEqual(['alice', 'bob']);
    expect(householdRecord).toEqual(before);
  } finally {
    vi.unstubAllGlobals();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('routes an enrolled station and two households through the installed media stores and playback policy', async ({ onTestFinished }) => {
  const { createMediaApiRuntime, createPlaybackAudiencePolicy } = await import('../../../../__app_modules/media/media/server/composition/api-runtime.mjs');
  const { roomAccess, screenIdentityResolver } = await import('#api/middleware/screenIdentityResolver.mjs');
  const { householdResolver } = await import('#api/middleware/householdResolver.mjs');
  const { installMediaRequestAccess } = await import('#composition/access/householdDispatch.mjs');
  const { ServiceCredentialRegistry } = await import('#apps/auth/ServiceCredentialRegistry.mjs');
  const { NodeServiceCredentialSecrets, YamlServiceCredentialStore } = await import('#adapters/auth/YamlServiceCredentialStore.mjs');
  const { generateKeyPairSync, sign } = await import('node:crypto');
  const root = mkdtempSync(path.join(os.tmpdir(), 'media-registry-owners-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const configService = {
    getDataDir: () => root, getAppConfig: () => ({}), getDefaultHouseholdId: () => 'home',
    getHouseholdPath: (area, id = 'home') => path.join(root, id, area),
    householdExists: id => ['home', 'east'].includes(id), getHouseholdDevices: id => ({ devices: { [id + '-tv']: { type: 'smart-tv' } } }),
  };
  const ledger = { plays: vi.fn(async () => []), nowPlaying: async () => [] };
  const v1Routers = {};
  const log = { child: () => log, info() {}, warn() {}, error() {}, debug() {} };
  const registry = new ServiceCredentialRegistry({
    repository: new YamlServiceCredentialStore({ householdIds: () => ['east'],
      dataService: { household: { resolvePath: key => path.join(root, 'east', key) } } }),
    now: Date.now, secrets: new NodeServiceCredentialSecrets(), runManagementAuthorized: (_, effect) => effect(), audit: () => {},
  });
  const station = 'east-tv';
  const grants = [['room.view','app','media'], ['media.registry.self','screen',station], ['media.registry.announce','screen',station]]
    .map(([action, type, id]) => ({ id: action, action, scope: 'resource', resource: { type, id }, grantee: { kind: 'device', id: station } }));
  const issued = await registry.issue({ ctx: { householdId: 'east' }, householdId: 'east', credentialId: station,
    kind: 'device', id: station, usages: ['station'], grants });
  const keys = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  await registry.redeemStation({ householdId: 'east', claim: issued.credential, screenId: station,
    publicKey: keys.publicKey.export({ type: 'spki', format: 'der' }).toString('base64') });
  const { challenge } = await registry.stationChallenge({ householdId: 'east', credentialId: station });
  const { session } = await registry.exchangeStationProof({ householdId: 'east', challenge,
    signature: sign('sha256', Buffer.from(challenge), keys.privateKey).toString('base64') });
  const catalog = createFoundationActionCatalog();
  for (const id of ['media.history', 'media.progress']) catalog.registerAction({
    id, scope: 'household', callerKinds: ['account'], surfaces: ['browser'], proof: ['session'],
  });
  const member = householdId => ({ householdId, personId: 'member', accountId: 'member', active: true,
    ageClass: 'adult', roles: ['admin'], revision: 1 });
  const browserGrants = ['media.history', 'media.progress', 'media.registry.read', 'media.registry.write',
    'media.screen.manage', 'media.catalog.import'].map(action => ({
    action, scope: 'household', grantee: { kind: 'role', id: 'admin' }, effect: 'allow',
  }));
  const accessService = new AccessService({ catalog, memberships: { forAccount: member },
    policies: { read: householdId => ({ householdId, grants: browserGrants, revision: 1 }) }, clock: Date.now, logger: {} });
  const runtime = { catalog, accessService, routes: { enabledFor: () => true, isCurrent: () => true }, sessionStore: { resolve: () => true } };
  let mediaHouse;
  const { result: installed } = await captureExpressAssembly({ Router: express.Router, catalog,
    policyRuntime: () => ({ runtime, primary: 'home', enforce: true }),
    assemble: async () => {
      const media = await createMediaApiRuntime({ configService, mediaProgressMemory: { listAllProgress: async () => [] },
        contentRegistry: { get: () => null }, contentServices: {}, rootLogger: log, mediaServices: {}, playLedger: ledger, v1Routers });
      mediaHouse = media.mediaHouse;
      return express.Router().use('/api/v1/media', v1Routers.media);
    },
  });
  const app = express().set('trust proxy', 'loopback');
  const origin = 'https://station.test';
  app.use(express.json());
  app.use('/api/v1', householdResolver({ householdContext: { exists: configService.householdExists, household: id => ({ id }) }, domainConfig: { domain_mapping: { 'home.test': 'home', 'east.test': 'east', 'station.test': 'east' } } }));
  app.use('/api/v1', (req, res, next) => {
    if (req.get('Host') !== 'station.test') req.authIdentity = { householdId: req.householdId, actor: { kind: 'account', id: 'member' },
      session: { id: 'sid' }, membership: member(req.householdId), evidence: [{ kind: 'session', expiresAt: Date.now() + 60000 }] };
    next();
  });
  app.use('/api/v1', screenIdentityResolver(), installMediaRequestAccess({ routes: runtime.routes, runtime, mediaOwner: 'home',
    playbackPolicy: (req, ownerId) => createPlaybackAudiencePolicy({ ownerId, runAuthorized: accessService.runAuthorized.bind(accessService),
      current: actor => actor.stationId ? req.currentMediaStation() : true,
      evaluator: { check: () => ({ effect: 'allow' }) } }) }),
    roomAccess({ scopedAuth: runtime, registry, stationOrigin: origin, installationHousehold: 'home' }));
  app.use(installed);
  const endpoint = (method, route, host) => request(app)[method]('/api/v1/media/' + route).set('Host', host);
  const kiosk = (method, route) => endpoint(method, route, 'station.test').set({ Origin: origin, 'X-Forwarded-Proto': 'https', Cookie: '__Host-dayside_station=' + session.credential });
  await kiosk('get', 'screens/self').expect(200, { id: 'fleet:east-tv' });
  await kiosk('post', 'screens/announce').send({ name: 'East TV', id: 'fleet:east-tv' }).expect(200);
  await kiosk('post', 'screens/announce').send({ id: 'fleet:other' }).expect(403);
  await kiosk('get', 'household/history').expect(403);
  await kiosk('post', 'screens/announce').set('Origin', 'https://home.test').send({}).expect(404);
  for (const household of ['home','east']) {
    const host = household + '.test';
    const routine = { id: 'automation:' + household, name: household, targets: [{ deviceId: 'fleet:' + household + '-tv', query: 'q' }], source: 'import', kind: 'automation' };
    await endpoint('put', 'routines/catalog', host).send({ routines: [routine] }).expect(200);
    await endpoint('post', 'screens', host).send({ name: household + '-screen' }).expect(201);
  }
  ledger.plays.mockClear();
  const east = await endpoint('get', 'screens', 'east.test').expect(200);
  expect(east.body.screens.map(row => row.id)).toContain('screen:east-screen');
  expect(east.body.screens.map(row => row.id)).not.toContain('screen:home-screen');
  expect((await endpoint('get', 'routines', 'east.test').expect(200)).body.routines.map(row => row.id)).toEqual(['automation:east']);
  await endpoint('get', 'household/history', 'east.test').expect(403);
  expect(ledger.plays).not.toHaveBeenCalled();
  expect((await endpoint('get', 'routines', 'home.test').expect(200)).body.routines.map(row => row.id)).toEqual(['automation:home']);
  await registry.revoke({ ctx: { householdId: 'east' }, householdId: 'east', credentialId: station, expectedVersion: 2 });
  const announce = vi.spyOn(mediaHouse.screenRegistry, 'announce');
  await kiosk('post', 'screens/announce').send({ id: 'fleet:east-tv' }).expect(401);
  expect(announce).not.toHaveBeenCalled();
});

it('reads and records course progress only for the current signed Piano card and lesson', async () => {
  const { createRoomActivities } = await import('#composition/access/roomActivities.mjs');
  const { roomAccess, screenIdentityResolver } = await import('#api/middleware/screenIdentityResolver.mjs');
  const { installMediaRequestAccess } = await import('#composition/access/householdDispatch.mjs');
  const { HouseholdDelegation } = await import('../../../../__capabilities/household-identity/server/public.mjs');
  const { generateKeyPairSync, sign } = await import('node:crypto');
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const directory = { member: (householdId, personId) => ({ householdId, personId, storageKey: 'student', active: true, revision: 1 }) };
  const delegation = new HouseholdDelegation({ directory, store: { read: () => ({
    revision: 1, homes: [{ householdId: 'home', personIds: ['child'] }], shares: [],
  }) } });
  const runtime = { directory, delegation, catalog: createFoundationActionCatalog(), routes: { enabledFor: () => true } };
  let now = 100;
  const activitySeats = createRoomActivities({ runtime, clock: () => now,
    dataService: { household: { readStrictEntry: () => ({ value: { piano: { gates: [] },
      readerKey: publicKey.export({ type: 'spki', format: 'pem' }) } }) } } });
  const registry = { verifyStation: (id, householdId) => ['piano1', 'piano2'].includes(id) && ({
    kind: 'device', id, householdId, version: 1, credentialId: id, grants: ['room.view','activity.record'].map(action =>
      ({ action, scope: 'resource', resource: { type: 'app', id: 'piano' } })),
  }) };
  const course = { execute: vi.fn(async () => ({ ok: true, result: { items: [{ plex: '47' }] } })) };
  const recorder = { execute: vi.fn(async () => ({ ok: true })) };
  const app = express().set('trust proxy', 'loopback');
  const origin = 'https://station.test';
  app.use(express.json(), (req, _res, next) => { req.householdId = 'home'; next(); });
  app.use('/api/v1', screenIdentityResolver(), installMediaRequestAccess({ routes: runtime.routes, runtime, mediaOwner: 'home' }),
    roomAccess({ registry, activitySeats, stationOrigin: origin, scopedAuth: runtime, installationHousehold: 'home' }));
  const { result: installed } = await captureExpressAssembly({ Router: express.Router, catalog: runtime.catalog,
    policyRuntime: () => ({ runtime, primary: 'home', enforce: true }),
    assemble() {
      const routes = express.Router();
      routes.use('/api/v1/piano', createPianoRouter(withPianoRouterServices({ pianoContainer: {
        isCourseServiceConfigured: () => true, getPlayableUnits: () => course,
        studioDatastore: { getRoster: () => [{ id: 'student', name: 'Student' }, { id: 'other', name: 'Other' }] },
      } })));
      return routes.use('/api/v1/play', createPlayRouter({ recordPlaybackProgress: recorder, logger: {} }));
    },
  });
  app.use(installed);
  const station = (method, path, id = 'piano1') => request(app)[method]('/api/v1/' + path)
    .set({ Host: 'station.test', Origin: origin, 'X-Forwarded-Proto': 'https', Cookie: '__Host-dayside_station=' + id });
  const read = (userId, stationId) => station('get', 'piano/courses/42/playable', stationId).query({ userId });
  const { buildWatchLogPayload } = await import('../../../../__app_modules/learning/piano/browser/PianoKiosk/modes/Videos/watchLog.js');
  const write = (userId, stationId, assetId = '47') => station('post', 'play/log', stationId)
    .send(buildWatchLogPayload({ contentId: 'plex:' + assetId, userId, seconds: 30, duration: 60, engaged: true }));
  await read('guest').expect(200);
  course.execute.mockClear();
  await read('student').expect(403);
  await write('student').expect(403);
  const payload = JSON.stringify({ purpose: 'dayside.activity', proof: 'card', revision: 1, hostId: 'home',
    stationId: 'piano1', activityId: 'piano', eventId: 'card-tap', participantId: 'child', expiresAt: 1000 });
  const evidence = { payload, signature: sign(null, Buffer.from(payload), privateKey).toString('base64url') };
  await station('post', 'piano/activity/seat', 'piano2').send(evidence).expect(403);
  const issued = await station('post', 'piano/activity/seat').send(evidence).expect(200);
  const roster = await station('get', 'piano/users').expect(200);
  expect(roster.body).toMatchObject({ station: true, seatRevision: 1, seatGeneration: expect.any(String), users: [{ id: 'student', name: 'Student' }] });
  const dismiss = { dismissRevision: 1, dismissGeneration: roster.body.seatGeneration };
  expect(dismiss.dismissGeneration).not.toBe(issued.body.seatId);
  await read('student', 'piano2').expect(403);
  await read('other').expect(403);
  expect(course.execute).not.toHaveBeenCalled();
  await read('student').expect(200);
  expect(course.execute).toHaveBeenCalledWith({ courseId: '42', userId: 'student' });
  await write('other').expect(403);
  await write('student', 'piano2').expect(403);
  await write('student', 'piano1', '48').expect(403);
  expect(recorder.execute).not.toHaveBeenCalled();
  await write('student').expect(200);
  expect(recorder.execute).toHaveBeenCalledWith(expect.objectContaining({ assetId: 'plex:47', userId: 'student', deviceId: 'fleet:piano1' }));
  await station('post', 'piano/activity/seat').send(dismiss).expect(204);
  await station('post', 'piano/activity/seat').send(evidence).expect(200, issued.body);
  await read('student').expect(403);
  await write('student').expect(403);
  await station('post', 'piano/activity').send({ seatId: issued.body.seatId, eventId: 'card-tap' }).expect(403);
  expect(recorder.execute).toHaveBeenCalledTimes(1);
  const second = payload.replace('card-tap', 'second-tap');
  await station('post', 'piano/activity/seat').send({ payload: second,
    signature: sign(null, Buffer.from(second), privateKey).toString('base64url') }).expect(200);
  await station('post', 'piano/activity/seat').send(dismiss).expect(204);
  await read('student').expect(200);
  await write('student').expect(200);
  now = 1001;
  await read('student').expect(403);
  await write('student').expect(403);
  expect(course.execute).toHaveBeenCalledTimes(2);
  expect(recorder.execute).toHaveBeenCalledTimes(2);
  await station('get', 'piano/users').expect(200, { station: true, seatRevision: null, seatGeneration: null, users: [] });
});
