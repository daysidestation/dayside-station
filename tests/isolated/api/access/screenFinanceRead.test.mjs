import express from 'express';
import request from 'supertest';
import { expect, it } from 'vitest';
import { liveBrowserAccess } from '#api/middleware/liveBrowserAccess.mjs';
import { screenIdentityResolver } from '#api/middleware/screenIdentityResolver.mjs';
import { permissionGate } from '#api/middleware/permissionGate.mjs';

const CHART = '/finance/data/daytoday';

function fixture({ local = true, enabled = true, user } = {}) {
  const devices = {
    'office-tv': { content_control: {}, screen_reads: ['finance.daytoday'] },
    'other-tv': { content_control: {} },
    'undeclared-screen': { screen_reads: ['finance.daytoday'] },
  };
  const served = [];
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    Object.assign(req, { householdId: 'home', isLocal: local, roles: ['kiosk'], user });
    const id = req.get('X-Dayside-Device');
    if (id) Object.assign(req, { deviceId: id, deviceIdSource: 'header' });
    next();
  });
  app.use(screenIdentityResolver({ isDeclaredScreen: id => Boolean(devices[id]?.content_control) }));
  const appRoutes = { finance: ['finance/*'] };
  const refuse = async () => { throw Object.assign(new Error('no'), { code: 'unauthenticated', status: 401 }); };
  app.use(liveBrowserAccess({
    policy: { enabled: () => enabled, run: refuse }, appRoutes,
    screenMayRead: (id, _householdId, grant) => devices[id]?.screen_reads?.includes(grant) === true,
  }));
  app.use(permissionGate({ roles: { kiosk: { apps: ['tv'] } }, appRoutes }));
  app.use((req, res) => { served.push([req.path, req.financeHouseholdId]); res.sendStatus(204); });
  const as = (method, path, screen = 'office-tv') => request(app)[method](path).set('X-Dayside-Device', `fleet:${screen}`);
  return { app, as, served, devices };
}

it('lets a granted screen read the day-to-day chart for its own household', async () => {
  const { as, served } = fixture();
  await as('get', CHART).expect(204).expect('Cache-Control', 'private, no-store');
  expect(served).toEqual([[CHART, 'home']]);
});

it('keeps everything else in Finance and Admin behind a sign-in for that screen', async () => {
  const { as, served } = fixture();
  for (const path of ['/finance', '/finance/data', '/finance/accounts', '/finance/transactions', '/finance/metrics',
    '/cost/dashboard', '/admin', '/finance/data/daytoday/extra', '/finance/data/daytoday/../../accounts', '/finance/data/daytoday%2F..%2Faccounts']) {
    expect((await as('get', path)).status, path).toBeGreaterThanOrEqual(400);
  }
  for (const method of ['post', 'put', 'patch', 'delete']) await as(method, CHART).expect(401);
  await as('get', `${CHART}?household=other`).expect(403);
  expect(served).toEqual([]);
});

it('refuses other screens, anonymous callers and requests from outside the house', async () => {
  const { app, as, served, devices } = fixture();
  await as('get', CHART, 'other-tv').expect(401);
  await as('get', CHART, 'undeclared-screen').expect(401);
  await request(app).get(CHART).expect(401);
  await request(app).get(CHART).set('X-Dayside-Device', 'browser:office-tv').expect(401);
  await fixture({ local: false }).as('get', CHART).expect(401);
  delete devices['office-tv'].screen_reads;
  await as('get', CHART).expect(401);
  expect(served).toEqual([]);
});

it('does not use the screen grant to rescue a signed-in person the policy refuses', async () => {
  const { as } = fixture({ user: { sub: 'member', sid: 's' } });
  await as('get', CHART).expect(401);
});

it('gives a screen name sent from outside nothing, though the proxy makes the visitor look local', async () => {
  const { as, served } = fixture();
  const proxied = chain => as('get', CHART).set({ 'X-Forwarded-For': chain, 'X-Real-IP': chain.split(', ').at(-1), 'X-Forwarded-Proto': 'https' });
  for (const chain of ['203.0.113.9', '203.0.113.9, 162.158.10.20', '192.168.1.40, 203.0.113.9, 162.158.10.20', '203.0.113.9, 192.168.1.40', '2001:db8::9']) {
    expect((await proxied(chain)).status, chain).toBe(401);
  }
  await as('get', CHART).set('CF-Ray', 'x').expect(401);
  expect(served).toEqual([]);
  await proxied('192.168.1.40').expect(204);
  expect(served).toEqual([[CHART, 'home']]);
});
