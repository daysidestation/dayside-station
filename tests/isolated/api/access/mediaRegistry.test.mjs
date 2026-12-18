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
