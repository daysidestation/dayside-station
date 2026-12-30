// @vitest-environment node
// Dayside Dispatch pairs from an address of its own, chrome-extension://<id>. That one address is let in where screens
// pair, and nothing else is. __docs/reference/core/network-exposure.md
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import request from 'supertest';
import { beforeEach, expect, it, onTestFinished } from 'vitest';
import { createPairAhead } from '#composition/access/pairAhead.mjs';
import { stationIngress } from '#api/middleware/screenIdentityResolver.mjs';
import { stationRouter } from '#api/v1/routers/device.mjs';
import { crossSiteGuard } from '#system/http/middleware/crossSiteGuard.mjs';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import { DISPATCH_KEY, extensionOrigin } from '#shared/contracts/devices/dispatchExtension.mjs';

const dispatch = extensionOrigin(createHash('sha256').update(Buffer.from(DISPATCH_KEY, 'base64')).digest('hex'));
let app, registry;

beforeEach(() => {
  const root = mkdtempSync(join(tmpdir(), 'dayside-dispatch-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const configService = { getDataDir: () => root, getDefaultHouseholdId: () => 'home', getHouseholdPath: (path = '') => join(root, 'household', path),
    getUserDir: id => join(root, 'users', id) };
  ({ registry } = createPairAhead({ dataService: new DataService({ configService }), householdId: 'home', clock: Date.now, sealWith: 'the station secret' }));
  app = express();
  app.set('trust proxy', 'loopback');
  // In the station's own order: other sites are refused first, then the pairing routes have their say.
  app.use(crossSiteGuard({ allowedOrigins: [] }), express.json(), (req, _res, next) => { req.householdId = 'home'; next(); });
  app.use('/api/v1/device/station', stationIngress(), stationRouter(registry));
});
/** As Chromium sends it from an extension that was given the station's address. */
const send = (step, body, headers = {}) => request(app).post('/api/v1/device/station/' + step)
  .set({ Host: 'station.example', 'X-Forwarded-Proto': 'https', Origin: dispatch, 'Sec-Fetch-Site': 'none', ...headers }).send(body);
const newKey = () => {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  return { privateKey, publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64') };
};

it('Dispatch asks for a code, answers a challenge with its key and gets its session in the answer', async () => {
  const { privateKey, publicKey } = newKey();
  const { body: { code } } = await send('pair', { publicKey }).expect(200);
  expect(code).toMatch(/^[A-Z0-9]{8}$/);
  // A wrong key is refused by the proof, as for any screen.
  await send('challenge', { credentialId: 'screen.nobody' }).expect(401);
  registry.stationChallenge = async () => ({ challenge: 'one~use' });
  registry.stationSession = async ({ signature }) => (signature ? { credential: 'a session', expiresAt: 1 } : null);
  const { body: { challenge } } = await send('challenge', { credentialId: 'screen.den' }).expect(200);
  const { body, headers } = await send('session', { challenge, signature: sign('sha256', Buffer.from(challenge), privateKey).toString('base64') }).expect(200);
  expect(body.credential).toBe('a session');
  expect(headers['set-cookie']).toBeUndefined();
  expect(headers['access-control-allow-origin']).toBeUndefined();
});

it.each(['redeem', 'report', 'hardware'])('Dispatch does not reach %s', step => send(step, {}).expect(403));

const id = dispatch.split('//')[1];
it.each([
  ['another extension', 'chrome-extension://' + 'a'.repeat(32)],
  ['a web page', 'https://other.example'],
  ['a web page named after the id', 'https://' + id],
  ['a longer id', dispatch + 'a'],
  ['a name under the id', dispatch + '.other.example'],
  ['a port', dispatch + ':443'],
  ['a path', dispatch + '/'],
  ['other letters', dispatch.toUpperCase()],
  ['another browser\'s scheme', 'moz-extension://' + id],
  ['two origins', dispatch + ', https://other.example'],
  ['no origin of its own', 'null'],
])('%s is refused at every step', async (_name, origin) => {
  // With the header a page cannot avoid, and without it, as an old browser would.
  for (const step of ['pair', 'challenge', 'session']) for (const site of ['none', 'cross-site']) {
    await send(step, { publicKey: newKey().publicKey }, { Origin: origin, 'Sec-Fetch-Site': site }).expect(403);
  }
});

it('a cookie of the browser, a cookie session, another method and plain http stay refused', async () => {
  await send('challenge', {}, { Cookie: '__Host-dayside_station=x' }).expect(403);
  await send('session', { browser: true }).expect(403);
  await send('challenge', {}, { 'X-Forwarded-Proto': 'http' }).expect(403);
  await send('challenge', {}, { 'Sec-Fetch-Site': 'cross-site' }).expect(403);
  await request(app).options('/api/v1/device/station/challenge')
    .set({ Host: 'station.example', 'X-Forwarded-Proto': 'https', Origin: dispatch, 'Access-Control-Request-Method': 'POST' }).expect(403);
});

it('the limit on open codes counts Dispatch like everybody else', async () => {
  const first = newKey().publicKey;
  const { body: { code } } = await send('pair', { publicKey: first }).expect(200);
  expect((await send('pair', { publicKey: first })).body.code).toBe(code);
  // 64 codes are open at most. One more, and the oldest is gone.
  for (let n = 0; n < 64; n += 1) await send('pair', { publicKey: newKey().publicKey }).expect(200);
  expect((await send('pair', { publicKey: first })).body.code).not.toBe(code);
});

it('under warn another origin gets through and is logged, plain http is still refused, and enforce refuses both', async () => {
  const logged = [];
  const ask = async (options, headers = {}) => {
    const house = express().set('trust proxy', 'loopback');
    house.use('/station', stationIngress(options), (_req, res) => res.sendStatus(200));
    return (await request(house).post('/station/pair').set({ Host: 'station.example', 'X-Forwarded-Proto': 'https', Origin: 'chrome-extension://' + 'b'.repeat(32), ...headers })).status;
  };
  const warn = { enforce: false, logger: { sampled: (event, data) => logged.push([event, data.step]) } };
  expect([await ask(warn), await ask(warn, { Origin: 'https://station.example' }), await ask(warn, { 'X-Forwarded-Proto': 'http' })]).toEqual([200, 200, 403]);
  expect(logged).toEqual([['access.station.would_refuse', '/pair']]);
  expect([await ask(), await ask(undefined, { 'X-Forwarded-Proto': 'http' })]).toEqual([403, 403]);
});
