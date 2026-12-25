// @vitest-environment node
import { expect, it } from 'vitest';
import express from 'express';
import { createServer } from 'node:https';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { chromium } from 'playwright';
import { roomAccess } from '#api/middleware/screenIdentityResolver.mjs';
import { createScreensRouter } from '#api/v1/routers/screens.mjs';
import { ScreensQueryService } from '../../../../__capabilities/screen-host/server/application/ScreensQueryService.mjs';
import { createPianoRouter } from '../../../../__app_modules/learning/piano/server/api/piano.mjs';
import * as sharedScreenPolicy from '#apps/auth/sharedScreen.mjs';

it('refreshes a shared TV and idle piano in Chromium and stops delivery on station revocation', async ({ onTestFinished }) => {
  const pem = execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
    '-subj', '/CN=localhost', '-keyout', '-'], { stdio: ['ignore', 'pipe', 'ignore'] });
  const app = express();
  const server = createServer({ cert: pem, key: pem }, app).listen(0, '127.0.0.1');
  onTestFinished(() => server.close());
  await once(server, 'listening');
  const stationOrigin = 'https://127.0.0.1:' + server.address().port;
  const householdId = 'default';
  let active = true;
  const station = { id: 'den', kind: 'device', householdId,
    grants: ['party-games', 'piano'].map(id => ({ scope: 'resource', action: 'room.view', resource: { type: 'app', id } })) };
  const registry = { verifyStation: async key => active && key === 'synthetic' ? station : null };
  app.get('/', (_req, res) => res.type('html').send('<title>Station</title>'));
  app.use((req, res, next) => { req.householdId = householdId; next(); });
  app.use(roomAccess({ sharedScreen: sharedScreenPolicy, registry, installationHousehold: householdId,
    scopedAuth: { routes: { enabledFor: () => true } } }));
  app.use('/screens', createScreensRouter({ screensQueryService: new ScreensQueryService({ screensRepository: {}, logger: {} }) }));
  let deliveries = 0;
  app.use('/piano', createPianoRouter({ pianoContainer: {}, producerRecords: {}, idFactory: () => 'test',
    displayConfig: () => ({ idleRefresh: ++deliveries * 30 }) }));
  let unauthorizedEffects = 0;
  app.post('/admin', (_req, res) => { unauthorizedEffects++; res.sendStatus(204); });
  const browser = await chromium.launch();
  onTestFinished(() => browser.close());
  const page = await browser.newPage({ ignoreHTTPSErrors: true });
  await page.goto(stationOrigin);
  const get = path => page.evaluate(async path => {
    const response = await fetch(path);
    return response.ok ? response.json() : response.status;
  }, path);
  const piano = '/piano/display-config';
  expect(await get(piano)).toBe(401);
  await page.context().addCookies([{ name: '__Host-dayside_station', value: 'synthetic', url: stationOrigin + '/', secure: true, httpOnly: true }]);
  expect(await get('/screens/den/apps/party-games')).toMatchObject({ householdId, stationId: 'den' });
  expect(await get(piano)).toEqual({ idleRefresh: 30 });
  await page.reload();
  expect(await get(piano)).toEqual({ idleRefresh: 60 });
  expect(await page.evaluate(async () => (await fetch('/admin', { method: 'POST' })).status)).toBe(403);
  active = false;
  expect(await get(piano)).toBe(401);
  expect([unauthorizedEffects, deliveries - 2]).toEqual([0, 0]);
}, 30000);
