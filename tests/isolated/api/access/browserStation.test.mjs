import express from 'express';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ServiceCredentialRegistry } from '#apps/auth/ServiceCredentialRegistry.mjs';
import { YamlServiceCredentialStore, NodeServiceCredentialSecrets } from '#adapters/auth/YamlServiceCredentialStore.mjs';
import { stationIngress, validateStationOrigin } from '#api/middleware/screenIdentityResolver.mjs';
import { stationRouter } from '#api/v1/routers/device.mjs';

it('requires a dedicated hostname for station cookies across ordinary HTTPS ports', () => {
  expect(() => validateStationOrigin('https://room.test:9443', { mappedHosts: ['room.test:9443', 'ROOM.test:443'] })).toThrow('dedicated');
  expect(() => validateStationOrigin('https://room.test', { ordinaryOrigins: ['https://room.test:9443/'] })).toThrow('dedicated');
  expect(() => validateStationOrigin('https://station.test:9443', { mappedHosts: ['station.test:9443', 'room.test:9443'] })).not.toThrow();
});

it('sets a host-only station cookie only for the exact browser origin', async () => {
  const registry = {
    exchangeStationProof: vi.fn().mockResolvedValueOnce({ session: { credential: 'opaque', expiresAt: Date.now() + 300_000 } })
      .mockResolvedValueOnce({ code: 'INVALID_PROOF' }),
    stationSession: vi.fn().mockResolvedValue({ credential: 'native', expiresAt: Date.now() + 300_000 }),
  };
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
  expect(registry.exchangeStationProof).not.toHaveBeenCalled();
  const browser = await sendBrowser('https://station.test').expect(204);
  const cookie = browser.headers['set-cookie'][0];
  expect(cookie).toContain('__Host-dayside_station=opaque');
  expect(cookie).toContain('Path=/');
  expect(cookie).toContain('HttpOnly');
  expect(cookie).toContain('Secure');
  expect(cookie).toContain('SameSite=Strict');
  expect(cookie).not.toMatch(/Domain=/i);
  const maxAge = Number(/Max-Age=(\d+)/.exec(cookie)?.[1]);
  expect(maxAge).toBeGreaterThan(0);
  expect(maxAge).toBeLessThanOrEqual(300);
  expect(browser.headers['cache-control']).toBe('no-store');
  await sendBrowser('https://station.test').expect(401);
  expect(registry.exchangeStationProof).toHaveBeenCalledTimes(2);

  const native = await request(app).post('/api/v1/device/station/session')
    .set('Host', 'station.test').send({ challenge: 'native-c', signature: 'native-s' })
    .expect(200);
  expect(native.body).toMatchObject({ credential: 'native', expiresAt: expect.any(Number) });
  expect(native.headers['set-cookie']).toBeUndefined();
});

it('issues a browser cookie from a real station credential and rejects expiry, foreign household, replay and revocation', async ({ onTestFinished }) => {
  const root = mkdtempSync(join(tmpdir(), 'iam-browser-station-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const householdId = 'home';
  let now = Date.now();
  let cookieNow = now;
  const repository = new YamlServiceCredentialStore({ householdIds: () => [householdId],
    dataService: { household: { resolvePath: key => join(root, key) } } });
  const registry = new ServiceCredentialRegistry({ repository, secrets: new NodeServiceCredentialSecrets(),
    runManagementAuthorized: (_, effect) => effect(), now: () => now, audit: () => {} });
  const issued = await registry.issue({ ctx: { householdId }, householdId, credentialId: 'hall', id: 'hall',
    kind: 'device', usages: ['station'], grants: [] });
  const keys = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const publicKey = keys.publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  expect(await registry.redeemStation({ householdId, claim: issued.credential, publicKey, screenId: 'wrong' })).toBeNull();
  expect(await registry.redeemStation({ householdId, claim: issued.credential, publicKey, screenId: 'hall' })).toMatchObject({ id: 'hall' });

  const app = express().set('trust proxy', true);
  app.use(express.json(), (req, _res, next) => { req.householdId = req.get('house') ?? householdId; next(); });
  app.use('/station', stationIngress('https://station.test'), stationRouter(registry, 'https://station.test', () => cookieNow));
  const challengeFor = async () => (await registry.stationChallenge({ householdId, credentialId: 'hall' })).challenge;
  const signed = async challenge => ({ challenge, signature: sign('sha256', Buffer.from(challenge), keys.privateKey).toString('base64') });
  const send = (body, origin = 'https://station.test', house = householdId) => request(app).post('/station/browser-session')
    .set('Host', 'station.test').set('X-Forwarded-Proto', 'https').set('house', house)
    .set('Origin', origin).send(body);

  const expiredChallenge = await challengeFor();
  now = (await registry.stationChallenge({ householdId, credentialId: 'hall' })).expiresAt;
  await send(await signed(expiredChallenge)).expect(401, { code: 'STALE_CHALLENGE' });
  now = Date.now();
  cookieNow = now;

  const challenge = await challengeFor();
  const proof = await signed(challenge);
  await request(app).post('/station/browser-session').set('Host', 'station.test')
    .set('X-Forwarded-Proto', 'https').send(proof).expect(403);
  await send(proof, 'https://station.test', 'foreign').expect(401);
  cookieNow = now + 250_000;
  const response = await send(proof).expect(204);
  const cookie = response.headers['set-cookie'][0];
  const maxAge = Number(/Max-Age=(\d+)/.exec(cookie)?.[1]);
  expect(maxAge).toBeGreaterThan(0);
  expect(maxAge).toBeLessThanOrEqual(50);
  const credential = cookie.split(';')[0].slice('__Host-dayside_station='.length);
  expect(await registry.verifyStation(credential, householdId)).toMatchObject({ id: 'hall', credentialId: 'hall' });
  expect(await registry.verifyStation(credential, 'foreign')).toBeNull();
  const status = (body, header = cookie.split(';')[0], origin = 'https://station.test') =>
    request(app).post('/station/browser-status').set('Host', 'station.test').set('X-Forwarded-Proto', 'https')
      .set('Origin', origin).set('Cookie', header).send(body);
  const expected = { credentialId: 'hall', screenId: 'hall' };
  // This station has no room.view grant. Cookie validity is independent of that policy.
  await status(expected).expect(204);
  await status({ ...expected, screenId: 'other' }).expect(401);
  await status({ ...expected, credentialId: 'other' }).expect(401);
  await status(expected, '').expect(401);
  await status(expected, cookie.split(';')[0], 'https://other.test').expect(403);
  await send(proof).expect(401);
  await registry.revoke({ householdId, ctx: { householdId }, credentialId: 'hall', expectedVersion: 2 });
  expect(await registry.verifyStation(credential, householdId)).toBeNull();
  await status(expected).expect(401);
});
