// @vitest-environment dayside-dom
import express from 'express';
import request from 'supertest';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';
import { roomAccess, screenIdentityResolver } from '#api/middleware/screenIdentityResolver.mjs';
import { permissionGate } from '#api/middleware/permissionGate.mjs';
import { createListRouter } from '../../../../__capabilities/content-catalog/server/api/list.mjs';
import { ListBrowseService } from '../../../../__capabilities/content-catalog/server/application/services/ListBrowseService.mjs';
import { RegistryContentCatalogGateway } from '../../../../__capabilities/content-catalog/server/adapters/RegistryContentCatalogGateway.mjs';
import { PianoConfigProjection } from '../../../../__app_modules/learning/piano/server/adapters/PianoConfigProjection.mjs';
import PianoUserContext from '../../../../__app_modules/learning/piano/browser/PianoKiosk/PianoUserContext.jsx';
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
