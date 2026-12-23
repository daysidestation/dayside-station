import { EventEmitter } from 'node:events';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import express from 'express';
import supertest from 'supertest';
import { afterEach, expect, it, vi } from 'vitest';
import { createApiRouter } from '#api/v1/routers/api.mjs';
import { createAdminRouter } from '#api/v1/routers/admin/index.mjs';
import { permissionGate } from '#api/middleware/permissionGate.mjs';
import { createAdminRecheck } from '#composition/starterLibrary.mjs';
import { simulatedStudio } from '../../../../tests/_lib/recording/simulatedStudio.mjs';
import { createRecordingStation } from './composition-station.mjs';

const cleanups = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup(); });

const accounts = { popeye: { roles: ['sysadmin'] }, olive: { roles: ['member'] } };
const roles = { sysadmin: { apps: ['*'] }, member: { apps: ['fitness'] } };
const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const operator = '/api/v1/admin/recording', control = '/api/v1/recording/control';

/** The station's own API: network role, session, permission gate, then the real routers. */
function api(config, { logger = { info: vi.fn(), error: vi.fn() } } = {}) {
  const live = new Set(['live-popeye', 'live-olive']);
  const checkAuthority = createAdminRecheck({ roles, sessions: { isActive: sid => live.has(sid) }, accounts: { getAccount: async id => accounts[id] ?? null } });
  const station = createRecordingStation({ config, householdId: 'home', checkAuthority, reservedPorts: [3111, 3112], logger });
  if (station) cleanups.push(station.close);
  const app = express().use(express.json()).use('/api/v1', (req, _res, next) => {
    const [person, sid] = (req.get('X-Session') ?? '').split(' ');
    req.householdId = req.get('X-Household') ?? 'home';
    if (person) Object.assign(req, { user: { sub: person, sid }, roles: accounts[person].roles });
    // Being in the house gives the admin role to a caller nobody signed in.
    else if (req.get('X-House')) req.roles = ['sysadmin'];
    next();
  }, permissionGate({ roles, appRoutes: { admin: ['admin/*'] } }), createApiRouter({ safeConfig: {}, logger: quiet, routers: {
    recording: station?.controlRouter,
    admin: createAdminRouter({ recordingRouter: station?.operatorRouter, logger: quiet, listManagementService: {}, yamlConfigFileService: {},
      appsConfigService: {}, schedulerAdminService: {}, integrationsQueryService: {}, householdAdminService: {}, adminImageService: {},
      adminArtService: { listWorks() {}, patchWork() {} } }),
  } }));
  const http = supertest(app);
  const status = (headers = {}) => http.get(operator + '/status').set(headers);
  return { station, http, status, logger, live };
}
const admin = { 'X-Session': 'popeye live-popeye' };

it.each([undefined, null])('does nothing at all without a recording block (%s)', async config => {
  const { station, http, status, logger } = api(config);
  expect(station).toBeNull();
  await status(admin).expect(404).expect(response => expect(response.body).toEqual({}));
  await http.post(control).send({}).expect(404).expect(response => expect(response.body).toEqual({}));
  expect(logger.info).not.toHaveBeenCalled();
  expect(logger.error).not.toHaveBeenCalled();
});

it('refuses a bad block with one clear error, touches no file and leaves the other routes alone', async () => {
  const { config, root, base } = await simulatedStudio(cleanups);
  const empty = path.join(base, 'empty'), shared = path.join(base, 'shared');
  mkdirSync(empty, { mode: 0o700 });
  mkdirSync(shared, { mode: 0o755 });
  const before = readdirSync(root).sort();
  for (const [change, error] of [
    [{ mode: 'physical' }, 'Recording mode must be synthetic'], [{ mode: undefined }, 'Recording mode must be synthetic'],
    [{ root: 'control' }, 'Recording root must be an absolute path'], [{ root: undefined }, 'Recording root must be an absolute path'],
    [{ root: path.resolve('recording-control') }, 'Recording root must be outside the application folder'],
    [{ root: path.resolve('.') }, 'Recording root must be outside the application folder'],
    [{ root: shared }, 'Private recording storage required'], [{ root: empty }, /ENOENT/],
    [{ participantId: undefined }, 'Recording participantId is missing or invalid'], [{ participantId: 'Not An Id' }, 'Recording participantId is missing or invalid'],
    [{ instanceId: undefined }, 'Recording instanceId is missing or invalid'], [{ instanceId: 'elsewhere' }, 'Recording root belongs to another instanceId'],
    [{ screenId: 7 }, 'Recording screenId is missing or invalid'],
    [{ displayPort: undefined }, 'Recording displayPort is missing or invalid'], [{ displayPort: 3111 }, 'Recording displayPort belongs to the station'],
    [{ displayHost: 'screen.example' }, 'Recording displayHost must be an IP address'],
  ]) {
    const { station, http, status, logger } = api({ ...config, ...change });
    expect(station, JSON.stringify(change)).toBeNull();
    expect(logger.error.mock.calls).toEqual([['recording.config.invalid', expect.objectContaining({ error: error instanceof RegExp ? expect.stringMatching(error) : error })]]);
    await status(admin).expect(404);
    await http.get('/api/v1/ping').expect(200);
  }
  for (const block of [true, 'synthetic', []]) expect(api(block).station).toBeNull();
  expect(readdirSync(root).sort()).toEqual(before);
  expect(readdirSync(empty)).toEqual([]);
});

it('opens the operator routes only to a signed-in administrator of this household', async () => {
  const { config } = await simulatedStudio(cleanups);
  const { station, http, status, live } = api(config);
  const refused = { code: 'recording_unavailable' };
  await status(admin).expect(404, refused);
  await station.start();
  await status(admin).expect(200, 'null');
  await status().expect(401);
  await status({ 'X-Session': 'olive live-olive' }).expect(403);
  await status({ 'X-House': '1' }).expect(404, refused);
  await status({ 'X-Session': 'popeye' }).expect(404, refused);
  await status({ ...admin, 'X-Household': 'away' }).expect(404, refused);
  await http.post(control).send({}).expect(404, refused);
  accounts.popeye.roles = ['member'];
  try { await status(admin).expect(403); } finally { accounts.popeye.roles = ['sysadmin']; }
  live.delete('live-popeye');
  await status(admin).expect(404, refused);
});

it('serves the display alone on its own port, without the station’s routes', async () => {
  const { config } = await simulatedStudio(cleanups);
  const { station, http, logger } = api(config);
  await station.start();
  const display = supertest(`http://127.0.0.1:${config.displayPort}`);
  const page = await display.get('/').expect(200);
  expect(page.text).toContain('<title>Recording display</title>');
  expect(page.headers['content-security-policy']).toMatch(/default-src 'none'.*frame-ancestors 'none'/);
  expect(page.headers['x-powered-by']).toBeUndefined();
  for (const asset of ['/display.js', '/display.css']) await display.get(asset).expect(200);
  for (const elsewhere of [operator + '/status', '/api/v1/ping', '/api/v1/admin', control.replace('/control', '')]) await display.get(elsewhere).expect(404);
  await display.post(control).send({}).expect(404);
  // And the station serves no display.
  for (const route of ['/api/v1/recording', '/api/v1/recording/display.js', operator + '/display.js']) await http.get(route).set(admin).expect(404);
  await http.post('/api/v1/recording/display/attach').send({ token: 'f'.repeat(64) }).expect(404);
  expect(logger.info).toHaveBeenCalledWith('recording.started', expect.objectContaining({ displayHost: '127.0.0.1', displayPort: config.displayPort }));
});

it('starts after the station is listening and releases everything when it stops', async () => {
  const studio = await simulatedStudio(cleanups);
  for (const stop of [({ server }) => server.emit('close'), ({ signals }) => signals.emit('SIGTERM')]) {
    const { station, status, logger } = api(studio.config);
    const server = new EventEmitter(), signals = new EventEmitter();
    station.follow(server, signals);
    expect(studio.listening()).toBe(false);
    server.emit('listening');
    await vi.waitFor(() => expect(logger.info).toHaveBeenCalledWith('recording.started', expect.anything()));
    expect(studio.listening()).toBe(true);
    await status(admin).expect(200);
    stop({ server, signals });
    await vi.waitFor(() => expect(logger.info).toHaveBeenCalledWith('recording.closed', expect.anything()));
    expect(studio.listening()).toBe(false);
    await status(admin).expect(404);
    await expect(fetch(`http://127.0.0.1:${studio.config.displayPort}`)).rejects.toThrow();
    expect(logger.error).not.toHaveBeenCalled();
  }
});

it('closes cleanly when it is stopped while still starting', async () => {
  const studio = await simulatedStudio(cleanups);
  const { station, status, logger } = api(studio.config);
  void station.start();
  await station.close();
  expect(studio.listening()).toBe(false);
  await status(admin).expect(404);
  expect(logger.info).not.toHaveBeenCalledWith('recording.started', expect.anything());
});

it('reports a taken display port, gives the directory back and keeps refusing', async () => {
  const studio = await simulatedStudio(cleanups);
  const other = createServer().listen(studio.config.displayPort, '127.0.0.1');
  await new Promise(resolve => other.once('listening', resolve));
  const { station, status, http, logger } = api(studio.config);
  try { await station.start(); } finally { await new Promise(resolve => other.close(resolve)); }
  expect(logger.error).toHaveBeenCalledWith('recording.start.failed', expect.objectContaining({ code: 'EADDRINUSE' }));
  expect(studio.listening()).toBe(false);
  await status(admin).expect(404, { code: 'recording_unavailable' });
  await http.get('/api/v1/ping').expect(200);
});

it('is wired into the server from system config', () => {
  const app = readFileSync('__backend/src/app.mjs', 'utf8');
  expect(app).toContain("config: configService.get('recording')");
  expect(app).toContain('recordingRouter: recordingStation?.operatorRouter');
  expect(app).toContain('v1Routers.recording = recordingStation.controlRouter');
  expect(app).toContain('recordingStation.follow(server)');
});
