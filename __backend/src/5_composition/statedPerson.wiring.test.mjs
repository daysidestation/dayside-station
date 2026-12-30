/**
 * A change that names another person than the one signed in is refused before any handler. That holds for every route,
 * also one added tomorrow, only while app.mjs keeps the check right after the sign-in and ahead of the routes.
 */
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { signToken } from '#system/auth/jwt.mjs';
import { tokenResolver } from '#api/middleware/tokenResolver.mjs';
import { statedPerson } from '#api/middleware/statedPerson.mjs';

const source = fs.readFileSync(path.resolve(import.meta.dirname, '..', 'app.mjs'), 'utf8');
const from = source.indexOf('const resolveToken = tokenResolver({');
const to = source.indexOf("app.use('/api/v1', markHttpMiddleware(restrictedInstructionSession));");

it('refuses a changing route it has never heard of, with the lines app.mjs mounts', async () => {
  expect(from).toBeGreaterThan(0);
  expect(to).toBeGreaterThan(from);
  const jwtSecret = 'test-secret', jwtConfig = { issuer: 'dayside', algorithm: 'HS256' };
  const app = express(), handled = vi.fn();
  new Function('app', 'tokenResolver', 'statedPerson', 'markHttpMiddleware', 'rootLogger', 'jwtSecret', 'jwtConfig',
    'authSessionStore', 'scopedAuthRuntime', 'configService', source.slice(from, to))(app, tokenResolver, statedPerson,
    handler => handler, { child: () => ({ warn() {} }) }, jwtSecret, jwtConfig, null, null, { getHeadOfHousehold: () => 'owner' });
  app.all('/api/v1/new/:thing', (req, res) => { handled(req.user?.sub ?? null); res.json({}); });
  const cookie = `dayside_session=${signToken({ sub: 'owner', roles: [] }, jwtSecret, { ...jwtConfig, expiresIn: '1h' })}`;
  const send = (method, person) => request(app)[method]('/api/v1/new/thing').set({ Cookie: cookie, 'X-Dayside-Person': person });
  for (const method of ['post', 'put', 'patch', 'delete']) {
    const { status, body } = await send(method, 'visitor');
    expect([method, status, body.code]).toEqual([method, 409, 'other_person']);
  }
  expect(handled).not.toHaveBeenCalled();
  expect((await send('post', 'owner')).status).toBe(200);
  expect(handled).toHaveBeenLastCalledWith('owner');
  const signedOut = person => request(app).post('/api/v1/new/thing').set('X-Dayside-Person', person);
  expect((await signedOut('visitor')).status).toBe(401);
  expect(handled).toHaveBeenCalledOnce();
  // At home in Warn the head's own page goes on without a session.
  expect((await signedOut('owner')).status).toBe(200);
  expect(handled).toHaveBeenLastCalledWith(null);
});

it('only routes with a device credential of their own stand ahead of it', () => {
  const ahead = source.slice(0, to);
  const mounts = [...ahead.matchAll(/\bapp\.(?:use|all|post|put|patch|delete)\(\s*['"`]([^'"`]+)['"`]/g)].map(match => match[1]);
  // '/api/v1' alone is middleware for everything; the webhook line only parses a body.
  expect([...new Set(mounts)].filter(mount => mount !== '/api/v1').sort()).toEqual([
    '/api/v1/device', '/api/v1/device/:deviceId/offline-binding', '/api/v1/device/:deviceId/offline-progress',
    '/api/v1/device/station', '/api/v1/fitness/provider/webhook',
  ]);
});
