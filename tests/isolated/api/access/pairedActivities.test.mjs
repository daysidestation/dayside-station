// @vitest-environment node
// What a paired screen may say and read about activities while the access rules are not enforced.
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import request from 'supertest';
import { beforeEach, expect, it, onTestFinished } from 'vitest';
import { createPairAhead } from '#composition/access/pairAhead.mjs';
import { loadDeviceActivityRollout } from '#composition/modules/deviceActivityRollout.mjs';
import { deviceResolver } from '#api/middleware/deviceResolver.mjs';
import { stationIngress } from '#api/middleware/screenIdentityResolver.mjs';
import { createDeviceRouter, stationRouter, workloadManagementRouter } from '#api/v1/routers/device.mjs';
import { DeviceActivityService } from '#apps/devices/services/DeviceActivityService.mjs';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import * as sharedScreenPolicy from '#apps/auth/sharedScreen.mjs';

let app, user, screens, home;
const secure = { Host: 'station.example', 'X-Forwarded-Proto': 'https' };

beforeEach(async () => {
  const root = mkdtempSync(join(tmpdir(), 'dayside-paired-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  home = false;
  const admin = { sub: 'pat', sid: 'one', roles: ['sysadmin'] };
  user = admin;
  const configService = { getDataDir: () => root, getDefaultHouseholdId: () => 'home',
    getHouseholdPath: (path = '') => join(root, 'household', path), getUserDir: id => join(root, 'users', id) };
  const ahead = createPairAhead({ dataService: new DataService({ configService }), householdId: 'home', clock: Date.now,
    roles: { sysadmin: { apps: ['*'] }, kiosk: { apps: ['device'] } }, sealWith: 'secret',
    fromHome: () => home, isDeclaredScreen: id => ['den', 'hall', 'desk'].includes(id) });
  const rollout = loadDeviceActivityRollout({ configService, dataService: { household: { readStrictEntry: () => (
    { found: true, value: { version: 1, publishers: ['den', 'hall'], readers: ['desk'] } }) } } });
  app = express();
  app.set('trust proxy', 'loopback');
  app.use(express.json(), deviceResolver(), (req, _res, next) => {
    Object.assign(req, { householdId: 'home', user, roles: user?.roles ?? (home ? ['kiosk'] : []), activityRollout: rollout });
    next();
  });
  app.use('/station', stationIngress(), stationRouter(ahead.registry));
  app.use('/manage', workloadManagementRouter(ahead.registry, { sharedScreen: sharedScreenPolicy, ahead: true, identify: ahead.identify,
    screensFor: () => ['den', 'hall', 'desk', 'attic'].map(id => ({ id, name: id })) }));
  app.use(ahead.home());
  app.use('/device', ahead.activities());
  app.use('/device', createDeviceRouter({ activityService: new DeviceActivityService({ acceptsPublisher: id => rollout.canPublish('home', id) }) }));

  screens = {};
  for (const id of ['den', 'desk', 'attic']) {
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const key = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
    const post = (path, body) => request(app).post('/station/' + path).set({ ...secure, Origin: 'https://station.example' }).send(body);
    const { body: { code } } = await post('pair', { publicKey: key }).expect(200);
    await request(app).post('/manage/pair').send({ screenId: id, code, areas: [{ id: 'home', act: false }] }).expect(200);
    const { credentialId } = (await post('pair', { publicKey: key })).body.paired;
    const { body: { challenge } } = await post('challenge', { credentialId });
    const { body } = await post('session', { challenge, signature: sign('sha256', Buffer.from(challenge), privateKey).toString('base64') });
    screens[id] = { cookie: '__Host-dayside_station=' + body.credential, credentialId };
  }
  user = undefined;
});

const page = (id, more = {}) => ({ ...secure, Origin: 'https://station.example', Cookie: screens[id].cookie, ...more });
const say = (target, headers, body = { action: 'open', slot: 'browser', instanceId: 'one' }) => request(app)
  .post(`/device/${target}/activities?version=1`).set(headers).send({ protocol: 'device-activities.v1', ...body });
const read = (path, headers) => request(app).get(`/device/${path}?version=1`).set(headers);

it('lets a named screen say what is on it, and a named reader see it', async () => {
  const { body: { lease, serverTime } } = await say('den', page('den', { 'X-Dayside-Device': 'fleet:den' })).expect(200);
  await say('den', page('den'), { action: 'replace', lease, revision: 1, report: { mode: 'full', observedAt: serverTime, activities: [
    { id: 'run', schema: 'game.session', version: 1, label: 'Chess', primary: false, focused: true,
      payload: { gameId: 'chess', title: 'Chess', phase: 'playing' } }] } }).expect(200);
  const { body } = await read('den/activities', page('desk')).expect(200);
  expect(body).toMatchObject({ deviceId: 'den', activities: [{ schema: 'game.session', payload: { title: 'Chess' } }] });
});

it('refuses every other writer', async () => {
  await say('hall', page('den')).expect(403); // a listed screen, but not this one
  await say('attic', page('attic')).expect(404); // paired, not listed
  await say('desk', page('desk')).expect(404); // a reader is no publisher
  await say('den', { ...secure, Origin: 'https://station.example', 'X-Dayside-Device': 'fleet:den' }).expect(403); // only says so
  await say('den', page('den', { 'X-Dayside-Device': 'fleet:hall' })).expect(403);
  await say('den', page('den', { Cookie: screens.den.cookie.slice(0, -2) + 'xx' })).expect(403);
  await say('den', page('den', { Cookie: screens.den.cookie + '; ' + screens.attic.cookie })).expect(403);
});

it('refuses a browser tab, signed in or not, under its own ID or a listed one', async () => {
  const tab = { ...secure, Origin: 'https://station.example', 'X-Dayside-Device': 'browser:a1b2c3d4e5f60718' };
  for (const person of [undefined, { sub: 'pat', sid: 'one', roles: ['sysadmin'] }]) {
    user = person;
    await say('browser:a1b2c3d4e5f60718', tab).expect(403);
    await say('den', tab).expect(403);
  }
  user = undefined;
  // The key belongs to one device: a paired screen's page that says it is a browser is not believed.
  await say('den', page('den', { 'X-Dayside-Device': 'browser:a1b2c3d4e5f60718' })).expect(403);
});

it('a paired screen is at home however it comes in: it reads the household, and a device that reports nothing is not there', async () => {
  for (const id of ['den', 'desk', 'attic']) {
    await read('den/activities', page(id)).expect(200);
    await read('activities', page(id)).expect(200);
  }
  await read('attic/activities', page('desk')).expect(404);
});

it('asks nobody at all to sign in, and refuses whoever is known', async () => {
  const phone = { ...secure, 'X-Dayside-Device': 'fleet:pocket' };
  await read('activities', phone).expect(401);
  await read('den/activities', phone).expect(401);
  await read('den/activities', { ...phone, Authorization: 'Bearer its-own-token' }).expect(403);
  user = { sub: 'kid', sid: 'two', roles: [] };
  await read('den/activities', phone).expect(403);
  user = { sub: 'pat', sid: 'one', roles: ['sysadmin'] };
  await read('activities', phone).expect(200);
  await read('den/activities', phone).expect(200);
});

it('refuses another site, plain http and a person signed in on the screen', async () => {
  await say('den', page('den', { Origin: 'https://elsewhere.example' })).expect(403);
  const { Origin: _, ...noOrigin } = page('den');
  await say('den', noOrigin).expect(403);
  await read('den/activities', page('desk', { Origin: 'https://elsewhere.example' })).expect(403);
  await read('den/activities', { ...secure, Cookie: screens.desk.cookie, 'Sec-Fetch-Site': 'cross-site' }).expect(403);
  await say('den', page('den', { 'X-Forwarded-Proto': 'http' })).expect(403);
  user = { sub: 'pat', roles: ['sysadmin'] };
  await say('den', page('den')).expect(403);
  await read('den/activities', page('desk')).expect(403);
});

it('stops a screen as soon as its pairing is removed', async () => {
  const { body: { lease, serverTime } } = await say('den', page('den')).expect(200);
  user = { sub: 'pat', sid: 'one', roles: ['sysadmin'] };
  await request(app).post('/manage/revoke').send({ credentialId: screens.den.credentialId, expectedVersion: 1 }).expect(200);
  user = undefined;
  await say('den', page('den'), { action: 'replace', lease, revision: 1, report: { mode: 'full', observedAt: serverTime, activities: [] } }).expect(403);
});

it('refuses nobody at home while the rules are not enforced: no pairing, no sign-in', async () => {
  home = true;
  const named = { ...secure, 'X-Dayside-Device': 'fleet:den' };
  const { body: { lease, serverTime } } = await say('den', named).expect(200);
  await say('den', named, { action: 'replace', lease, revision: 1, report: { mode: 'full', observedAt: serverTime, activities: [] } }).expect(200);
  for (const caller of [named, { ...secure }, { ...secure, 'X-Dayside-Device': 'browser:one' }]) {
    await read('den/activities', caller).expect(200);
    await read('activities', caller).expect(200);
  }
  // A page speaks for the screen it is and for no other, and another site's page speaks for none.
  await say('hall', named).expect(403);
  await say('browser:a1b2c3d4e5f60718', { ...secure, 'X-Dayside-Device': 'browser:a1b2c3d4e5f60718' }).expect(404);
  await say('den', { ...named, 'Sec-Fetch-Site': 'cross-site' }).expect(403);
  await read('den/activities', { ...secure, 'Sec-Fetch-Site': 'cross-site' }).expect(401);
  home = false;
  await say('den', named).expect(403);
  await read('den/activities', named).expect(401);
});
