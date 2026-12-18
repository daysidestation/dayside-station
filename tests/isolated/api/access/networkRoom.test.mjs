// @vitest-environment node
import { it, expect } from 'vitest';
import { projectNetworkView } from '#api/v1/routers/screens.mjs';

it('limits a shared layout to its current household and policy revision', () => {
  const network = { householdId: 'home', zone: 'lan', revision: 1 };
  const args = { network, householdId: 'home', screenId: 'office', policy: { revision: 1, views: ['office'] },
    screen: { layout: [], data: { token: 'private' } } };
  expect(projectNetworkView(args)).toEqual({ networkView: true, screen: 'office', layout: [] });
  expect(projectNetworkView({ ...args, householdId: 'east' })).toBeNull();
  expect(projectNetworkView({ ...args, policy: { ...args.policy, revision: 2 } })).toBeNull();
  expect(projectNetworkView({ ...args, screen: { layout: { widget: 'clock', props: { url: 'private' } } } })).toBeNull();
});

import express from 'express';
import request from 'supertest';
import { vi } from 'vitest';
import { roomAccess, sharedScreenRead } from '#api/middleware/screenIdentityResolver.mjs';
import { createScreensRouter } from '#api/v1/routers/screens.mjs';
import { permissionGate } from '#api/middleware/permissionGate.mjs';

it.each([false, true])('checks access around the mounted read with isolation %s', async isolated => {
  const app = express();
  let revision = 1;
  const networkPolicy = () => ({ revision, views: ['office'] });
  const getScreen = vi.fn(async () => ({ outcome: 'found', screen: { layout: [], data: { secret: true } } }));
  const appRoutes = { screens: ['screens/*'] };
  app.use((req, res, next) => {
    req.householdId = 'home';
    req.network = { householdId: 'home', zone: 'lan', revision: 1 };
    next();
  });
  const options = { networkPolicy, appRoutes, installationHousehold: 'home', stationOrigin: 'https://station.test' };
  app.use(sharedScreenRead(options));
  if (isolated) app.use(roomAccess({ ...options, scopedAuth: { routes: { enabledFor: () => true } },
    registry: { verifyStation: async () => null } }));
  app.use(permissionGate({ roles: {}, appRoutes, requireAdmission: isolated }));
  app.use('/screens', createScreensRouter({ ...options, screensQueryService: { getScreen } }));
  await request(app).get('/screens/other').set('X-Dayside-Device','fleet:office').expect(403);
  await request(app).get('/screens/office').set('Origin','https://foreign.test').expect(403);
  await request(app).get('/screens/office').set('Cookie','__Host-dayside_station=revoked').expect(isolated ? 403 : 401);
  const write = await request(app).post('/screens/office');
  expect(write.status).toBeGreaterThanOrEqual(400);
  expect(getScreen).not.toHaveBeenCalled();
  await request(app).get('/screens/office').expect('Cache-Control', /no-store/).expect(200)
    .expect({ screen: 'office', layout: [], networkView: true });
  await request(app).head('/screens/office').expect(200);
  getScreen.mockImplementationOnce(async () => {
    revision++;
    return { outcome: 'found', screen: { layout: [] } };
  });
  await request(app).get('/screens/office').expect(403);
});
