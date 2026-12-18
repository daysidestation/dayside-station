import express from 'express';
import request from 'supertest';
import { expect, test } from '@playwright/test';
import { roomAccess } from '../../../../__backend/src/4_api/middleware/screenIdentityResolver.mjs';

test('normal screen entry offers enrollment for missing station proof and keeps layout denial separate', async ({ page, baseURL }) => {
  const origin = 'https://station.test';
  const principal = { householdId: 'home', kind: 'device', id: 'office', credentialId: 'office-key', grants: [] };
  const app = express().set('trust proxy', true);
  app.use('/api/v1', (req, res, next) => {
    req.householdId = 'home';
    if (req.path === '/auth/context') res.set({
      'X-Dayside-Station-Origin': origin,
      'X-Dayside-Station-Household': 'home',
    });
    next();
  }, roomAccess({
    registry: { verifyStation: token => token === 'fixture' ? principal : null },
    stationOrigin: origin, installationHousehold: 'home', scopedAuth: { routes: { enabledFor: () => true } },
  }));
  app.get('/api/v1/supervision/bootstrap', (_req, res) => res.json({ enabled: false }));

  await page.routeWebSocket('**/*', () => {});
  await page.route(origin + '/**', async route => {
    const { pathname, search } = new URL(route.request().url());
    if (!pathname.startsWith('/api/')) {
      const asset = await route.fetch({ url: new URL(pathname + search, baseURL).href });
      return route.fulfill({ response: asset });
    }
    const call = request(app)[route.request().method().toLowerCase()](pathname + search)
      .set('Host', 'station.test').set('X-Forwarded-Proto', 'https');
    const cookie = await route.request().headerValue('cookie');
    if (cookie) call.set('Cookie', cookie);
    const reply = await call;
    return route.fulfill({ status: reply.status, headers: reply.headers, body: reply.text || '' });
  });

  const screenURL = origin + '/screen/office';
  const load = () => page.waitForResponse(response => response.url() === origin + '/api/v1/screens/office');
  const first = load();
  await page.goto(screenURL);
  expect((await first).status()).toBe(401);
  await expect(page.getByLabel('One-time pairing code')).toBeVisible();
  await page.context().addCookies([{ url: origin, name: '__Host-dayside_station', value: 'fixture', secure: true, httpOnly: true }]);
  const denied = load();
  await page.reload();
  expect((await denied).status()).toBe(403);
  await expect(page.getByRole('button', { name: 'Pair this screen' })).toBeVisible();
  await expect(page.getByLabel('One-time pairing code')).toHaveCount(0);
});
