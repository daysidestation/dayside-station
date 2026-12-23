// @vitest-environment node
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import request from 'supertest';
import { beforeEach, expect, it, onTestFinished } from 'vitest';
import { createPairAhead } from '#composition/access/pairAhead.mjs';
import { stationIngress } from '#api/middleware/screenIdentityResolver.mjs';
import { stationRouter, workloadManagementRouter } from '#api/v1/routers/device.mjs';
import { DataService } from '#adapters/persistence/files/DataService.mjs';

const origin = 'https://station.example';
const roles = { family: { apps: ['home'] }, sysadmin: { apps: ['*'] } };
const owner = { sub: 'pat', sid: 'one', roles: ['sysadmin'] };
let app, ahead, user, networkRoles, now;

beforeEach(() => {
  const root = mkdtempSync(join(tmpdir(), 'dayside-pair-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  now = 1_800_000_000_000;
  user = owner;
  networkRoles = [];
  const configService = { getDataDir: () => root, getDefaultHouseholdId: () => 'home', getHouseholdPath: (path = '') => join(root, 'household', path),
    getUserDir: id => join(root, 'users', id) };
  ahead = createPairAhead({ dataService: new DataService({ configService }), householdId: 'home', clock: () => now, roles });
  app = express();
  app.set('trust proxy', 'loopback');
  app.use(express.json(), (req, _res, next) => { req.householdId = 'home'; req.user = user; req.roles = networkRoles; next(); });
  app.use('/station', stationIngress(origin), stationRouter(ahead.registry));
  app.use('/manage', workloadManagementRouter(ahead.registry, { ahead: true, identify: ahead.identify, stationOrigin: origin,
    screensFor: () => [{ id: 'den', name: 'Den TV' }] }));
});
const station = (path, body, headers = {}) => request(app).post('/station/' + path)
  .set({ Host: 'station.example', 'X-Forwarded-Proto': 'https', Origin: origin, ...headers }).send(body);
const manage = (path, body = {}) => request(app).post('/manage/' + path).send(body);

function newScreen() {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const key = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  return { ask: async () => (await station('pair', { publicKey: key }).expect(200)).body,
    async open(credentialId) {
      const { body: { challenge } } = await station('challenge', { credentialId });
      return challenge ? station('session', { challenge, signature: sign('sha256', Buffer.from(challenge), privateKey).toString('base64') }) : null;
    } };
}

it('pairs, changes and removes a screen while enforcement is off', async () => {
  const den = newScreen();
  const { code } = await den.ask();
  const areas = [{ id: 'home', act: false }];
  await manage('pair', { screenId: 'den', code, areas }).expect(200);
  const { credentialId } = (await den.ask()).paired;
  const { body: session } = await (await den.open(credentialId));
  expect(await ahead.registry.verifyStation(session.credential, 'home')).toMatchObject({ id: 'den', kind: 'device' });
  const { body } = await manage('screens').expect(200);
  expect(body).toMatchObject({ ahead: true, stationOrigin: origin, screens: [{ id: 'den', paired: true, version: 1, areas }] });
  await manage('areas', { screenId: 'den', expectedVersion: 1, areas: [{ id: 'media', act: true }] }).expect(200);
  await manage('revoke', { credentialId, expectedVersion: 2 }).expect(200);
  expect(await den.open(credentialId)).toBeNull();
});

it('takes only a signed-in administrator, and never the house network alone', async () => {
  const { code } = await newScreen().ask();
  const pair = () => manage('pair', { screenId: 'den', code, areas: [{ id: 'home', act: true }] });
  networkRoles = ['sysadmin'];
  for (const caller of [undefined, { ...owner, roles: ['family'] }, { ...owner, roles: [] }, { ...owner, sid: null }]) {
    user = caller;
    await pair().expect(403);
    await manage('screens').expect(403);
  }
  user = owner;
  await pair().expect(200);
});

it('manages no other credential, and pairs only at the screens\' own address', async () => {
  for (const path of ['issue', 'rotate', 'metadata', 'bindOwner']) await manage(path, { credentialId: 'x' }).expect(404);
  await station('pair', { publicKey: 'x' }, { Host: 'home.example' }).expect(403);
  await station('pair', { publicKey: 'x' }, { 'X-Forwarded-Proto': 'http' }).expect(403);
});
