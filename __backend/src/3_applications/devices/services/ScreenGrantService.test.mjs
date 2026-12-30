// @vitest-environment node
import express from 'express';
import request from 'supertest';
import { beforeEach, expect, it } from 'vitest';
import { createDeviceRouter } from '#api/v1/routers/device.mjs';
import { roomAccess } from '#api/middleware/screenIdentityResolver.mjs';
import * as sharedScreen from '#apps/auth/sharedScreen.mjs';
import { ScreenPairService } from './ScreenPairService.mjs';
import { ScreenGrantService } from './ScreenGrantService.mjs';

let now, wallOffset, power, pairs, grants, old, notifications;
const clock = { now: () => now + wallOffset, epoch: () => now + wallOffset, elapsed: () => now };
const make = () => new ScreenGrantService({ householdId: 'home', clock, answer: id => pairs.answer(id) });
beforeEach(async () => {
  now = 0;
  wallOffset = 0;
  power = 'off';
  notifications = [];
  old = null;
  grants = make();
  pairs = new ScreenPairService({
    pairs: () => [{ tv: 'tv', monitor: 'desk', display: 'panel' }], clock,
    readReport: () => ({ online: true, report: { displays: [{ id: 'panel', connected: true }] } }),
    readPower: async () => ({ panel: power }), sessions: { getSnapshot: () => null },
    grants,
    onLead: () => { if (old) notifications.push(grants.current(old)); },
  });
  await pairs.tick();
  now = 24000;
  old = { householdId: 'home', deviceId: 'desk', ...grants.claim('desk', 'a') };
  expect(grants.current(old)).toBe(true);
});
async function transfer() {
  power = 'on';
  await pairs.tick();
  now += 4000;
  await pairs.tick();
}
it('secondTab', () => { expect(grants.claim('desk', 'b')).toBeNull(); });
it('revoked', async () => {
  await transfer();
  expect(grants.current(old)).toBe(false);
  expect(notifications.slice(-2)).toEqual([false, false]);
  grants.changeOwner('tv', 'desk');
  expect(grants.current(old)).toBe(false);
});
it('noAck', async () => {
  await transfer();
  expect([23999, 24000].map(t => {
    now = 24000 + t;
    return !!grants.claim('tv', 'b');
  })).toEqual([false, true]);
});
it('restart', () => {
  const next = make();
  next.changeOwner('tv', 'desk');
  now += 23999;
  expect(next.claim('desk', 'b')).toBeNull();
  now++;
  expect(next.claim('desk', 'b')).toMatchObject({ generation: expect.not.stringMatching(old.generation), sessionId: old.sessionId });
});
it('requires a matching teardown and ignores stale releases and renewals', async () => {
  await transfer();
  grants.release({ ...old, householdId: 'other' });
  expect(grants.claim('tv', 'b')).toBeNull();
  grants.release(old);
  const next = grants.claim('tv', 'b');
  expect(next.sessionId).toBe(old.sessionId);
  grants.release(old);
  expect(grants.claim('tv', 'b', next.generation)).toEqual(next);
  now += 24000;
  expect(grants.claim('tv', 'b', next.generation)).toBeNull();
});
function api(screenPairs = pairs) {
  const app = express();
  app.set('trust proxy', 'loopback');
  const station = { kind: 'device', householdId: 'home', id: 'desk', credentialId: 'key', version: 1,
    grants: sharedScreen.sharedScreenGrants('desk', [{ id: 'piano', act: true }]) };
  app.use('/api/v1', express.json(), (req, res, next) => { req.householdId = 'home'; next(); },
    roomAccess({ sharedScreen, registry: { verifyStation: () => station }, installationHousehold: 'home',
      scopedAuth: { routes: { enabledFor: () => true } }, appRoutes: {} }));
  app.use('/api/v1/device', createDeviceRouter({ screenPairs, screenGrants: grants }));
  return request(app);
}
const headers = { Host: 'station.example', Origin: 'https://station.example', 'X-Forwarded-Proto': 'https', Cookie: '__Host-dayside_station=synthetic' };
it('tells a page the screens of its own device, and nothing about another', async () => {
  const path = '/api/v1/device/desk/screens';
  await api(null).get(path).set(headers).expect(503);
  await api({ view: () => ({ screens: [], ready: true }) }).get(path).set(headers).expect(200, { screens: [], ready: true });
  const { body } = await api().get(path).set(headers).expect(200);
  expect(body).toMatchObject({ ready: true, epoch: expect.any(String), revision: expect.any(Number) });
  expect(body.screens.map(({ page, role }) => [page, role])).toEqual([['tv', 'sidecar'], ['desk', 'main']]);
  await api().get('/api/v1/device/tv/screens').set(headers).expect(403);
  await api().get('/api/v1/device/kitchen/screens').set(headers).expect(403);
});
it('has no piano to give to a device with one screen, and no old address', async () => {
  const claim = { op: 'claim', instanceId: 'a' };
  await api({ answer: () => null }).post('/api/v1/device/desk/piano/grant').set(headers).send(claim).expect(409);
  for (const [method, path] of [['get', '/pair'], ['post', '/pair/grant']]) {
    const { status } = await api()[method]('/api/v1/device/desk' + path).set(headers).send(method === 'post' ? claim : undefined);
    expect([403, 404]).toContain(status);
  }
});
it('accepts only the verified station and rejects a stale renewal', async () => {
  const path = '/api/v1/device/desk/piano/grant';
  const client = api();
  const claim = { op: 'claim', instanceId: 'a' };
  await client.post(path).set('X-Device-Id', 'fleet:desk').send(claim).expect(403);
  await client.post(path.replace('desk', 'tv')).set(headers).send(claim).expect(403);
  grants.release(old);
  const { body } = await client.post(path).set(headers).send(claim).expect(200);
  expect(body).toMatchObject({ instanceId: 'a', ttlMs: 24000, sessionId: old.sessionId });
  await client.post(path).set(headers).send({ ...body, op: 'renew' }).expect(200);
  await client.post(path).set(headers).send({ ...body, op: 'release' }).expect(204);
  await client.post(path).set(headers).send({ ...body, op: 'renew' }).expect(409);
});

it('counts presence on either display across a transfer and detects a gap over 6000 ms', async () => {
  grants.observe('desk');
  await transfer();
  now += 2000;
  grants.observe('tv');
  expect(grants.contactFor('desk')).toEqual({ since: 24000, lastContact: 30000 });
  now += 6001;
  grants.observe('desk');
  expect(grants.contactFor('tv')).toEqual({ since: 36001, lastContact: 36001 });
});

it('uses elapsed time for boot and replacement even when the wall clock jumps forward', async () => {
  const restarted = make();
  restarted.changeOwner('tv', 'desk');
  wallOffset = 3600000;
  grants.observe('desk');
  expect(grants.contactFor('desk').lastContact).toBe(now + wallOffset);
  expect(grants.current(old)).toBe(true);
  expect(restarted.claim('desk', 'b')).toBeNull();
  await transfer();
  now += 19999;
  expect(grants.claim('tv', 'b')).toBeNull();
  now++;
  expect(grants.claim('tv', 'b')).toBeTruthy();
});
