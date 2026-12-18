import express from 'express';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { stationIngress } from '#api/middleware/screenIdentityResolver.mjs';
import { stationRouter } from '#api/v1/routers/device.mjs';

it('sets a host-only station cookie only for the exact browser origin', async () => {
  const registry = { stationSession: vi.fn()
    .mockResolvedValueOnce({ credential: 'opaque', expiresAt: Date.now() + 300_000 })
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ credential: 'native', expiresAt: Date.now() + 300_000 }) };
  const app = express();
  app.use(express.json(), (req, _res, next) => {
    Object.defineProperty(req, 'secure', { configurable: true, value: true });
    req.householdId = 'home';
    next();
  });
  app.use('/api/v1/device/station', stationIngress('https://station.test'),
    stationRouter(registry, 'https://station.test'));
  const sendBrowser = origin => request(app).post('/api/v1/device/station/browser-session')
    .set('Host', 'station.test').set('Origin', origin).send({ challenge: 'c', signature: 's' });

  await sendBrowser('https://other.test').expect(403);
  expect(registry.stationSession).not.toHaveBeenCalled();
  const browser = await sendBrowser('https://station.test').expect(204);
  const cookie = browser.headers['set-cookie'][0];
  expect(cookie).toContain('__Host-dayside_station=opaque');
  expect(cookie).toContain('Path=/');
  expect(cookie).toContain('HttpOnly');
  expect(cookie).toContain('Secure');
  expect(cookie).toContain('SameSite=Strict');
  expect(cookie).not.toMatch(/Domain=/i);
  expect(cookie).toMatch(/Max-Age=(?:[1-9]\d{0,2}|300)(?:;|$)/);
  expect(browser.headers['cache-control']).toBe('no-store');
  await sendBrowser('https://station.test').expect(401);
  expect(registry.stationSession).toHaveBeenCalledTimes(2);

  const native = await request(app).post('/api/v1/device/station/session')
    .set('Host', 'station.test').send({ challenge: 'native-c', signature: 'native-s' })
    .expect(200);
  expect(native.body).toMatchObject({ credential: 'native', expiresAt: expect.any(Number) });
  expect(native.headers['set-cookie']).toBeUndefined();
});
