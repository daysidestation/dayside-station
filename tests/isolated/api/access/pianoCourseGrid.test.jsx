// @vitest-environment dayside-dom
import express from 'express';
import request from 'supertest';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';
import { roomAccess, screenIdentityResolver } from '#api/middleware/screenIdentityResolver.mjs';
import { permissionGate } from '#api/middleware/permissionGate.mjs';
import { createListRouter } from '../../../../__capabilities/content-catalog/server/api/list.mjs';
import { ListBrowseService } from '../../../../__capabilities/content-catalog/server/application/services/ListBrowseService.mjs';
import { RegistryContentCatalogGateway } from '../../../../__capabilities/content-catalog/server/adapters/RegistryContentCatalogGateway.mjs';
import { PianoConfigProjection } from '../../../../__app_modules/learning/piano/server/adapters/PianoConfigProjection.mjs';
import PianoUserContext, { PianoUserProvider, usePianoUser } from '../../../../__app_modules/learning/piano/browser/PianoKiosk/PianoUserContext.jsx';
import CourseGrid from '../../../../__app_modules/learning/piano/browser/PianoKiosk/modes/Videos/CourseGrid.jsx';
import { resolveCourseGroups } from '../../../../__app_modules/learning/piano/browser/PianoKiosk/modes/Videos/courseGroups.js';

it('opens configured course tiles as a station guest through the mounted Plex list route', async ({ onTestFinished }) => {
  const app = express().set('trust proxy', 'loopback');
  const catalog = createFoundationActionCatalog();
  const runtime = { catalog, routes: { enabledFor: () => true } };
  const appRoutes = { piano: ['piano'], list: ['list'] };
  const videos = { collections: [{ label: 'Courses', plex: ['plex:81'], exclude_shows: ['plex:12'] }] };
  const configs = { pianos: { studio: { screensaver: { deviceId: 'tablet' }, videos },
    den: { videos: { plexCollection: 'plex:82' } } } };
  const cfg = new PianoConfigProjection({ configService: { getHouseholdAppConfig: (hid, appId) =>
    hid === 'home' && appId === 'piano' ? configs : null } });
  const room = { action: 'room.view', scope: 'resource', resource: { type: 'app', id: 'piano' } };
  const grant = { action: 'piano.course.list', scope: 'resource', resource: { type: 'plex-collection', id: '81' } };
  let current = { id: 'tablet', householdId: 'home', kind: 'device', credentialId: 'tablet-credential', version: 2, grants: [room, grant] };
  const registry = { verifyStation: token => token === 'session' ? current : null };
  const tile = (id, type, title) => ({ id: 'plex:' + id, metadata: { type }, title, playCount: 99, thumbnail: '/private/thumbnail' });
  const adapter = { getItem: vi.fn(async () => ({ title: 'Music' })), getContainerInfo: vi.fn(async () => ({ type: 'collection' })),
    getList: vi.fn(async () => [tile(11, 'show', 'Piano Practice'), tile(12, 'show', 'Hidden Course'), tile(13, 'movie', 'Film')]) };
  const contentQueryService = { enrichWithWatchState: vi.fn() };
  const listBrowse = new ListBrowseService({ contentCatalog: new RegistryContentCatalogGateway({ registry: { get: k => k === 'plex' && adapter } }), contentQueryService });
  const { result } = await captureExpressAssembly({ Router: express.Router, catalog, policyRuntime: () => ({ runtime, primary: 'home', enforce: true }),
    assemble: () => express.Router().use('/api/v1/list', createListRouter({ listBrowse })) });
  app.use('/api/v1', (req, res, next) => { req.householdId = 'home'; next(); },
    screenIdentityResolver(), roomAccess({ scopedAuth: runtime, registry, installationHousehold: 'home', stationOrigin: 'https://station.test', appRoutes,
      pianoCollections: (hid, screen, key) => cfg.stationCourseCollection(hid, screen, key) }),
    permissionGate({ appRoutes, requireAdmission: true, inheritedAdmission: runtime.inheritedAdmission }));
  app.use(result);
  const get = (path, headers = {}) => request(app).get('/api/v1/' + path)
    .set({ Host: 'station.test', Cookie: '__Host-dayside_station=session', 'X-Forwarded-Proto': 'https', ...headers });
  const fetcher = vi.fn(async url => {
    const response = await get(new URL(url).pathname.slice('/api/v1/'.length));
    return new Response(response.text, { status: response.status, headers: { 'Content-Type': response.headers['content-type'] } });
  });
  vi.stubGlobal('fetch', fetcher);
  onTestFinished(() => vi.unstubAllGlobals());
  const select = vi.fn();
  render(<PianoUserContext.Provider value={{ station: true, currentUser: 'guest' }}>
    <CourseGrid groups={resolveCourseGroups(videos)} onSelect={select} />
  </PianoUserContext.Provider>);
  fireEvent.click(await screen.findByRole('button', { name: 'Piano Practice' }));
  expect(select).toHaveBeenCalledWith({ id: 'plex:11', title: 'Piano Practice', type: 'show' });
  expect(screen.queryByText('Hidden Course')).toBeNull();
  expect(screen.queryByText('Film')).toBeNull();
  expect(fetcher.mock.calls.map(([url]) => new URL(url).pathname)).toEqual(['/api/v1/list/plex/81']);
  expect(contentQueryService.enrichWithWatchState).not.toHaveBeenCalled();
  const allowed = await get('list/plex/81').expect(200);
  expect(allowed.body).toEqual({ title: 'Music', items: [{ id: 'plex:11', title: 'Piano Practice', type: 'show' }] });
  for (const path of ['list/plex/82', 'list/plex/81?sort=title', 'list/plex/81/expand', 'list/plex:81', 'list', 'list/plex/81/']) {
    await get(path).expect(403);
  }
  const original = current;
  current = { ...original, id: 'den' };
  await get('list/plex/81').expect(403);
  current = { ...original, grants: [grant, { ...room, resource: { type: 'app', id: 'media' } }] };
  await get('list/plex/81').expect(403);
  current = { ...original, grants: [room] };
  await get('list/plex/81').expect(403);
  current = { ...original, grants: [room, { ...grant, resource: { type: 'plex-collection', id: '82' } }] };
  await get('list/plex/82').expect(403);
  current = null;
  await get('list/plex/81').expect(401);
  expect(adapter.getItem).toHaveBeenCalledTimes(2);
  expect(adapter.getList).toHaveBeenCalledTimes(2);
  current = original;
  adapter.getList.mockImplementationOnce(async () => { current = null; return [tile(10, 'show', 'Withheld')]; });
  const refused = await get('list/plex/81').expect(403);
  expect(refused.text).not.toContain('Withheld');
});

it('keeps a mounted kiosk on the new card after the room service restarts at the same revision', async ({ onTestFinished }) => {
  const { generateKeyPairSync, sign } = await import('node:crypto');
  const { createRoomActivities } = await import('#composition/access/roomActivities.mjs');
  const { HouseholdDelegation } = await import('../../../../__capabilities/household-identity/server/public.mjs');
  const { createPianoRouter } = await import('../../../../__app_modules/learning/piano/server/api/piano.mjs');
  const { withPianoRouterServices } = await import('../../../_lib/pianoRouterDeps.mjs');
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const people = ['alice', 'bob'];
  const directory = { member: (householdId, personId) => ({ householdId, personId, storageKey: personId, active: true, revision: 1 }) };
  const delegation = new HouseholdDelegation({ directory, store: { read: () => ({
    revision: 1, homes: [{ householdId: 'home', personIds: people }], shares: [],
  }) } });
  const runtime = { directory, delegation, routes: { enabledFor: () => true } };
  const station = { householdId: 'home', id: 'keyboard', kind: 'device', credentialId: 'keys', version: 2,
    grants: ['room.view', 'activity.record'].map(action => ({ action, scope: 'resource', resource: { type: 'app', id: 'piano' } })) };
  function startServer() {
    const activitySeats = createRoomActivities({ runtime, clock: () => 100, dataService: { household: {
      readStrictEntry: () => ({ value: { piano: { gates: [] }, readerKey: publicKey.export({ type: 'spki', format: 'pem' }) } }),
    } } });
    const app = express().set('trust proxy', 'loopback');
    app.use(express.json(), (req, _res, next) => { req.householdId = 'home'; next(); });
    app.use('/api/v1', roomAccess({ activitySeats, scopedAuth: runtime, registry: { verifyStation: () => station },
      stationOrigin: 'https://station.test', installationHousehold: 'home' }));
    app.use('/api/v1/piano', createPianoRouter(withPianoRouterServices({ pianoContainer: {
      studioDatastore: { getRoster: () => people.map(id => ({ id, name: id })) },
    } })));
    return app;
  }
  let server = startServer();
  const call = (method, path) => request(server)[method](path).set({
    Host: 'station.test', Origin: 'https://station.test', 'X-Forwarded-Proto': 'https', Cookie: '__Host-dayside_station=session',
  });
  const seatPath = '/api/v1/piano/activity/seat';
  async function tap(person) {
    const payload = JSON.stringify({ purpose: 'dayside.activity', hostId: 'home', stationId: 'keyboard', activityId: 'piano',
      participantId: person, eventId: 'reader-' + person, proof: 'card', revision: 1, expiresAt: 1000 });
    const issued = await call('post', seatPath).send({ payload, signature: sign(null, Buffer.from(payload), privateKey).toString('base64url') }).expect(200);
    return issued.body.seatId;
  }
  const release = Promise.withResolvers();
  const received = Promise.withResolvers();
  const completed = Promise.withResolvers();
  vi.stubGlobal('fetch', async (url, options) => {
    const path = new URL(url).pathname;
    const body = options.body && JSON.parse(options.body);
    if (path === seatPath) {
      received.resolve(body);
      await release.promise;
    }
    const response = await call(options.method.toLowerCase(), path).send(body);
    if (path === seatPath) completed.resolve(response.status);
    return new Response(response.status === 204 ? null : response.text, { status: response.status });
  });
  onTestFinished(() => { release.resolve(); vi.unstubAllGlobals(); });
  const firstSeat = await tap('alice');
  const { result } = renderHook(usePianoUser, { wrapper: ({ children }) => <PianoUserProvider pianoId="keyboard">{children}</PianoUserProvider> });
  await waitFor(() => expect(result.current.currentUser).toBe('alice'));
  const firstGeneration = result.current.seatGeneration;
  expect(result.current.seatRevision).toBe(1);
  expect(firstGeneration).not.toBe(firstSeat);
  act(() => result.current.setCurrentUser('guest'));
  expect(await received.promise).toEqual({ dismissRevision: 1, dismissGeneration: firstGeneration });
  expect(result.current.currentUser).toBe('guest');

  server = startServer();
  const secondSeat = await tap('bob');
  await waitFor(() => expect(result.current.currentUser).toBe('bob'), { timeout: 8000 });
  expect(result.current.seatRevision).toBe(1);
  const secondGeneration = result.current.seatGeneration;
  expect(secondGeneration).toEqual(expect.any(String));
  expect([firstGeneration, secondSeat]).not.toContain(secondGeneration);
  release.resolve();
  expect(await completed.promise).toBe(204);
  await call('post', seatPath).send({ dismissRevision: 1 }).expect(403);
  const active = await call('get', '/api/v1/piano/users').expect(200);
  expect(active.body).toMatchObject({ seatGeneration: secondGeneration, seatRevision: 1, users: [{ id: 'bob' }] });
}, 15000);
