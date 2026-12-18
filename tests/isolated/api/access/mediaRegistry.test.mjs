import express from 'express';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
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
    req.householdId = req.screen.householdId;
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
    () => request(app).post(path).set('owner', 'east').send({ id: 'browser:office' }),
  ]) await send().expect(403);
  expect(announce).toHaveBeenCalledTimes(1);
});

it('derives an account browser target from the verified session and rejects client substitutions', async () => {
  const announce = vi.fn(async ({ householdId, id }) => ({ id, householdId }));
  const app = express();
  app.use(express.json(), (req, _res, next) => {
    req.householdId = 'home';
    req.authIdentity = { householdId: 'home', actor: { kind: 'account', id: 'alice' }, session: { id: 'session-a' } };
    next();
  });
  app.use('/api/v1/media', createMediaHouseRouter({ screenRegistry: { announce } }));
  const expectedId = 'browser:' + createHash('sha256').update(['home', 'alice', 'session-a'].join('\0')).digest('base64url').slice(0, 32);
  const path = '/api/v1/media/screens/announce';
  await request(app).post(path).send({ id: expectedId }).expect(200);
  expect(announce).toHaveBeenCalledWith(expect.objectContaining({ id: expectedId, householdId: 'home' }));
  await request(app).post(path).set('X-Dayside-Device', 'browser:spoofed').send({ name: 'Spoof' }).expect(403);
  await request(app).post(path).send({ id: 'browser:spoofed' }).expect(403);
  expect(announce).toHaveBeenCalledTimes(1);
});
