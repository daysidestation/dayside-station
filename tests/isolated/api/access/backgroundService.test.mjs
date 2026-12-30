// @vitest-environment node
import express from 'express';
import { spawnSync } from 'node:child_process';
import request from 'supertest';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';
import { policyForHttp } from '#composition/access/routerPolicies.mjs';
import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { BACKGROUND_SERVICES } from '#apps/auth/backgroundService.mjs';
import { ServiceCredentialRegistry } from '#apps/auth/ServiceCredentialRegistry.mjs';
import { NodeServiceCredentialSecrets, YamlServiceCredentialStore } from '#adapters/auth/YamlServiceCredentialStore.mjs';
import { roomAccess } from '#api/middleware/screenIdentityResolver.mjs';
import { createTriggerRouter } from '../../../../__capabilities/device-dispatch/server/api/trigger.mjs';
import { loadContractManifests } from '#system/config/apiContractLoader.mjs';
import { serviceAccess } from '#api/middleware/serviceAccess.mjs';
import { permissionGate } from '#api/middleware/permissionGate.mjs';
import { createServiceKeys, main } from '../../../../tools/cli/service-key.cli.mjs';
import { rootRefusal } from '../../../../tools/cli/_dataOwner.mjs';
import * as sharedScreenPolicy from '#apps/auth/sharedScreen.mjs';
import * as backgroundServicePolicy from '#apps/auth/backgroundService.mjs';

const ran = vi.fn();
const triggerDispatchService = {
  handleTrigger: async (...args) => { ran(...args); return { ok: true }; }, setNote: async (...args) => { ran(...args); return { ok: true }; },
  dispatchVerified: async () => ({ ok: false, code: 'AUTHORIZE_DENIED' }),
};
const extra = ['GET /home/photo', 'GET /content-filter/library', 'DELETE /content-filter/:ratingKey/parts/:id', 'POST /home/ha/script/:scriptId', 'GET /finance/accounts', 'GET /health/day'];
let root, app, keys, atHandler, facts, now;

beforeEach(async () => {
  ran.mockClear();
  atHandler = null;
  now = 1_800_000_000_000;
  facts = { switches: ['switch.speaker'], alertService: 'phone' };
  root = mkdtempSync(join(tmpdir(), 'dayside-service-key-'));
  const dataService = { household: { resolvePath: (path, household) => join(root, household, path) } };
  keys = createServiceKeys({ dataService, householdId: 'home', clock: () => now });
  const registry = new ServiceCredentialRegistry({ secrets: new NodeServiceCredentialSecrets(), now: () => now,
    repository: new YamlServiceCredentialStore({ dataService, householdIds: () => ['home', 'east'] }), runManagementAuthorized: () => { throw new Error('no'); } });
  const catalog = createFoundationActionCatalog();
  const runtime = { catalog, routes: { enabledFor: () => true } };
  const appRoutes = { home: ['home/*'], finance: ['finance/*'], fitness: ['fitness/*'] };
  const { result } = await captureExpressAssembly({ Router: express.Router, catalog,
    policyRuntime: () => ({ runtime, primary: 'home', enforce: true }),
    assemble() {
      const server = express();
      server.use('/api/v1', express.json(), (req, _res, next) => { req.householdId = req.get('test-household') ?? 'home'; req.verifyWorkload = async () => null; next(); },
        serviceAccess({ backgroundService: backgroundServicePolicy, registry, scopedAuth: runtime, installationHousehold: 'home', facts: () => facts, appRoutes }),
        roomAccess({ sharedScreen: sharedScreenPolicy, registry, installationHousehold: 'home', scopedAuth: runtime, appRoutes }),
        permissionGate({ requireAdmission: true, appRoutes, inheritedAdmission: (...args) => runtime.inheritedAdmission(...args) }),
        async (_req, _res, next) => { await atHandler?.(); next(); });
      const listed = Object.values(BACKGROUND_SERVICES).flatMap(service => service.calls).filter(call => call.method !== 'HEAD')
        .map(call => `${call.method} ${call.path}`);
      for (const row of new Set([...listed, ...extra])) {
        const [method, path] = row.split(' ');
        // Match the production router mount. Express supplies '/' inside the router.
        if (path === '/client-log') {
          server.use('/api/v1/client-log', express.Router().post('/', (_req, res) => { ran(row); res.json({}); }));
          continue;
        }
        if (path.startsWith('/trigger/')) continue; // The real handler, below.
        server[method.toLowerCase()]('/api/v1' + path, (_req, res) => { ran(row); res.json({}); });
      }
      server.use('/api/v1/trigger', createTriggerRouter({ triggerDispatchService, sideEffectExecutor: { execute: ran } }));
      return server;
    } });
  app = result;
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const caller = key => (method, path, body) => {
  const sent = request(app)[method]('/api/v1' + path).set('Authorization', 'Bearer ' + key);
  return body ? sent.send(body) : sent;
};
const issued = async id => caller((await keys.issue(id)).credential);

it('every listed call is a real reviewed route', () => {
  for (const { calls } of Object.values(BACKGROUND_SERVICES)) {
    for (const call of calls) expect(policyForHttp(call.method, '/api/v1' + call.path), call.operation).toBeTruthy();
  }
});

it('the content filter worker claims and reports work, and changes no filter', async () => {
  const call = await issued('content-filter-worker');
  await call('post', '/content-filter/jobs/claim', { owner: 'w' }).expect(200);
  await call('post', '/content-filter/12/jobs/r1/progress', {}).expect(200);
  await call('put', '/content-filter/12/clips/a.mp4', {}).expect(200);
  for (const [method, path] of [['get', '/content-filter/library'], ['delete', '/content-filter/12/parts/1'], ['get', '/queue/plex/1'],
    ['get', '/finance/accounts'], ['get', '/health/day'], ['post', '/client-log'], ['post', '/fitness/kiosk_screenshot']]) {
    await call(method, path).expect(403);
  }
  expect(ran).toHaveBeenCalledTimes(3);
});

it('the hub plays music and switches only its own speakers', async () => {
  const call = await issued('playback-hub');
  await call('get', '/queue/plex/1').expect(200);
  await call('head', '/stream/plex:1').expect(200);
  await call('get', '/proxy/plex/library/parts/9/1/file.mp3').expect(200);
  for (const path of ['/proxy/plex/library/sections', '/proxy/plex/library/parts/%2e%2e/sections', '/proxy/plex/music/..%2fsections']) await call('get', path).expect(403);
  const turn = (entity_id, service = 'turn_on', more = {}) => call('post', '/home-automation/ha/call', { domain: 'switch', service, data: { entity_id, ...more } });
  await turn('switch.speaker').expect(200);
  await turn('switch.speaker', 'turn_off').expect(200);
  await turn('switch.garage_door').expect(403);
  await turn(['switch.speaker', 'switch.garage_door']).expect(403);
  await turn('switch.speaker', 'toggle').expect(403);
  await turn('switch.speaker', 'turn_on', { area_id: 'all' }).expect(403);
  await call('post', '/home/ha/call', { domain: 'lock', service: 'unlock', data: { entity_id: 'switch.speaker' } }).expect(403);
  await call('post', '/home/ha/call', { domain: 'notify', service: 'phone', data: { message: 'A speaker is silent' } }).expect(200);
  await call('post', '/home/ha/call', { domain: 'notify', service: 'everyone', data: { message: 'x' } }).expect(403);
  await call('get', '/home-automation/ha/state/switch.speaker').expect(200);
  await call('get', '/home-automation/ha/state/lock.front').expect(403);
  await call('post', '/home/ha/script/lamp').expect(403);
  // With no readable speaker list it switches nothing.
  facts = { switches: [], alertService: null };
  await turn('switch.speaker').expect(403);
  await call('post', '/home/ha/call', { domain: 'notify', data: { message: 'x' } }).expect(403);
});

it('the garage sensors read their configuration and nothing else', async () => {
  const call = await issued('garage-sensors');
  await call('get', '/fitness').expect(200);
  await call('get', '/emulator/input/report-decoders').expect(200);
  for (const [method, path] of [['post', '/fitness/kiosk_screenshot'], ['get', '/health/day'], ['get', '/finance/accounts'], ['get', '/queue/plex/1']]) {
    await call(method, path).expect(403);
  }
  expect(ran).toHaveBeenCalledTimes(2);
});

it('the watch presses remote keys and nothing else', async () => {
  const call = await issued('watch-remote');
  await call('post', '/device/tv/input', { commandId: 'one', action: 'select' }).expect(200);
  for (const [method, path] of [['get', '/device'], ['get', '/device/tv/off'], ['post', '/device/tv/activity-control'], ['get', '/fitness']]) {
    await call(method, path).expect(403);
  }
});

it('Home Assistant works the screens and passes on taps, and reads nobody\'s records', async () => {
  const call = await issued('home-assistant');
  await call('get', '/device/den/on').expect(200);
  await call('get', '/device/den/load?queue=music').expect(200);
  await call('post', '/device/den/ambience', { tier: 'active' }).expect(200);
  await call('get', '/trigger/den/nfc/04ab?scan_id=one').expect(200, { ok: true });
  expect(ran).toHaveBeenLastCalledWith('den', 'nfc', '04ab', expect.objectContaining({ scanId: 'one' }));
  await call('put', '/trigger/den/nfc/04ab/note', { note: 'Blue tag' }).expect(200);
  await call('get', '/gratitude/card/print').expect(200);
  await call('get', '/gratitude/card/print/den').expect(200);
  await call('post', '/donow/approvals/a1/approve?token=t').expect(200);
  expect(ran).toHaveBeenCalledTimes(8);
  for (const [method, path] of [['get', '/health/day'], ['get', '/finance/accounts'], ['post', '/home/ha/call'], ['post', '/trigger/side-effect'],
    ['post', '/trigger/den/voice'], ['post', '/content-filter/jobs/claim'], ['get', '/fitness/emergency']]) await call(method, path).expect(403);
  expect(ran).toHaveBeenCalledTimes(8);
});

it('an e-ink panel fetches its picture and turns its page', async () => {
  const call = await issued('eink-panels');
  for (const path of ['/eink/hall/config?bat=3900', '/eink/hall/panel', '/eink/hall/action/next']) await call('get', path).expect(200);
  for (const path of ['/device/den/on', '/home/photo', '/health/day', '/fitness']) await call('get', path).expect(403);
});

it('house upkeep asks whether the house is busy, and changes nothing', async () => {
  const call = await issued('house-upkeep');
  for (const path of ['/fitness/emergency', '/arcade-game-sessions/open', '/content-filter/jobs', '/school/reading/session?location=den']) {
    await call('get', path).expect(200);
  }
  for (const [method, path] of [['get', '/fitness'], ['get', '/device/den/off'], ['post', '/content-filter/jobs/claim'], ['get', '/health/day']]) {
    await call(method, path).expect(403);
  }
});

it('stops at the handler when the key was revoked after the request came in', async () => {
  const call = await issued('content-filter-worker');
  atHandler = () => keys.revoke('content-filter-worker');
  await call('post', '/content-filter/jobs/claim', {}).expect(403);
  atHandler = null;
  await call('post', '/content-filter/jobs/claim', {}).expect(401);
  expect(ran).not.toHaveBeenCalled();
  // A new key can be made after a revoked one.
  await (await issued('content-filter-worker'))('post', '/content-filter/jobs/claim', {}).expect(200);
});

it('a replaced key works for five more minutes, and only in its own household', async () => {
  const old = await issued('garage-keypad');
  const next = caller((await keys.replace('garage-keypad')).credential);
  const send = call => call('post', '/fitness/kiosk_screenshot', { deviceId: 'tv' });
  await send(old).expect(200);
  await send(next).expect(200);
  await send(next).set('test-household', 'east').expect(401);
  await next('post', '/fitness/kiosk_screenshot', { householdId: 'east' }).expect(403);
  now += 300_001;
  await send(old).expect(401);
  await send(next).expect(200);
  await send(caller('dlsc1~home~service.garage-keypad~2~' + 'A'.repeat(43))).expect(401);
});

it('writes a key to a new private file and never prints it', async () => {
  const output = { write: vi.fn() };
  const out = join(root, 'hub.key');
  await main(['issue', 'playback-hub', '--out', out, '--header'], { keys, output });
  expect(statSync(out).mode & 0o777).toBe(0o600);
  const line = readFileSync(out, 'utf8');
  expect(line).toMatch(/^Authorization: Bearer dlsc1~home~\S+\n$/);
  await main(['list'], { keys, output });
  expect(output.write.mock.calls.flat().join('')).toContain('playback-hub\tkey 1');
  expect(output.write.mock.calls.flat().join('')).not.toContain(line.split(' ')[2].trim());
  // An existing file is not overwritten, and no key changes.
  await expect(main(['replace', 'playback-hub', '--out', out], { keys, output })).rejects.toThrow();
  expect(keys.list().find(row => row.id === 'playback-hub').version).toBe(1);
  // A failed issue leaves no empty file.
  await expect(main(['issue', 'playback-hub', '--out', out + '2'], { keys, output })).rejects.toThrow('already has a key');
  expect(existsSync(out + '2')).toBe(false);
  await expect(main(['issue', 'unknown', '--out', out + '3'], { keys, output })).rejects.toThrow('Unknown service');
});

it('refuses to run as root when the data belongs to the server\'s own user', () => {
  const ask = (uid, owner) => rootRefusal('/data', 'tools/cli/service-key.cli.mjs', { uid, ownerOf: () => owner });
  expect(ask(0, 1000)).toContain('docker exec -u node dayside-station node tools/cli/service-key.cli.mjs');
  expect(ask(0, 0)).toBeNull();
  expect(ask(1000, 1000)).toBeNull();
});

// Exercise the command entry points with an ordinary user's empty data folder.
// Report uid 0 only to the child process. No system privilege or real keys are used.
it.runIf(process.getuid?.() > 0).each(['service-key', 'screen-key'])('blocks root-owned credential records in %s before opening the store', name => {
  const command = 'tools/cli/' + name + '.cli.mjs';
  const action = name === 'service-key' ? 'revoke' : 'remove';
  const child = spawnSync(process.execPath, ['--import', 'data:text/javascript,process.getuid=()=>0', command, action, 'sample'], {
    env: { DAYSIDE_DATA_PATH: root, NODE_ENV: 'test', HOME: root }, encoding: 'utf8', timeout: 15_000,
  });
  expect(child.status).toBe(1);
  expect(child.stderr).toContain('docker exec -u node dayside-station node ' + command);
}, 20_000);

it('lets the playback hub report events at a mounted router root', async () => {
  const call = await issued('playback-hub');
  await call('post', '/client-log?source=hub', { events: [] }).expect(200);
  expect(ran).toHaveBeenCalledWith('POST /client-log');
});

it('lists every operation whose contract says it is open to the device operator', () => {
  const [{ operations }] = loadContractManifests(['__backend']);
  const open = operations.filter(row => /open to the device-operator service key/.test(row.http?.description)).map(row => row.operation);
  expect(open).toContain('GET /api/v1/fleet/hardware');
  expect(BACKGROUND_SERVICES['device-operator'].calls.map(call => call.operation)).toEqual(expect.arrayContaining(open));
});
