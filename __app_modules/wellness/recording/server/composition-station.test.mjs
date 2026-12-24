import { EventEmitter } from 'node:events';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import express from 'express';
import supertest from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiRouter } from '#api/v1/routers/api.mjs';
import { createAdminRouter } from '#api/v1/routers/admin/index.mjs';
import { permissionGate } from '#api/middleware/permissionGate.mjs';
import { createAdminRecheck } from '#composition/starterLibrary.mjs';
import { simulatedStudio } from '../../../../tests/_lib/recording/simulatedStudio.mjs';
import { filmingStation, forward, startTake } from '../../../../tests/_lib/recording/filmTake.mjs';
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
  const overview = (headers = {}) => http.get(operator + '/overview').set(headers);
  return { station, http, status, overview, logger, live };
}
const admin = { 'X-Session': 'popeye live-popeye' };

it.each([undefined, null])('does nothing at all without a recording block (%s)', async config => {
  const { station, http, status, overview, logger } = api(config);
  expect(station).toBeNull();
  for (const read of [status, overview]) await read(admin).expect(404).expect(response => expect(response.body).toEqual({}));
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
  const { station, http, status, overview, live } = api(config);
  const refused = { code: 'recording_unavailable' };
  await status(admin).expect(404, refused);
  await station.start();
  await status(admin).expect(200, 'null');
  await status().expect(401);
  await status({ 'X-Session': 'olive live-olive' }).expect(403);
  await overview(admin).expect(200);
  await overview().expect(401);
  await overview({ 'X-Session': 'olive live-olive' }).expect(403);
  await overview({ 'X-House': '1' }).expect(404, refused);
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
  expect(app).toContain('nameOf: displayNameOf');
  expect(app).toContain('isDemoHousehold: () => isDemoHousehold(configService.getDataDir()), saveWorkout: saveRecordedWorkout');
});

describe('what the operator sees', () => {
  async function open(options, change) {
    const studio = await simulatedStudio(cleanups);
    Object.assign(studio.config, change);
    const logger = { info: vi.fn(), error: vi.fn() };
    const filming = await filmingStation({ studio, cleanups, logger, nameOf: id => ({ popeye: 'Popeye' })[id], ...options });
    return { studio, logger, ...filming, see: async () => (await filming.look('/overview')).body };
  }

  it('is everything there is to choose, ready to send back', async () => {
    const { see, studio } = await open();
    expect(await see()).toEqual({
      participant: { id: 'popeye', name: 'Popeye' },
      display: { port: studio.config.displayPort, address: `http://127.0.0.1:${studio.config.displayPort}/`, stationOnly: true },
      instanceId: 'studio', generation: 'generation-1', take: null,
      programs: [{ id: 'bike-ride', title: 'Synthetic ride', durationSeconds: 1200, approved: true }],
      rooms: [{ id: 'studio-room', controllerId: 'controller-1', screenId: 'studio-screen', problems: [], sensors: [
        { id: 'strap', kind: 'heart-rate', receiverIds: ['receiver-1'], problems: [], unavailableReceivers: [] },
        { id: 'bike', kind: 'cadence', receiverIds: ['receiver-1'], problems: [], unavailableReceivers: [] },
      ] }],
    });
  });

  it.each([
    ['an unhealthy room', ([room]) => { room.healthy = false; }, ['room-unhealthy']],
    ['an unpaired controller', ([room]) => { room.controller.paired = false; }, ['controller-unpaired']],
    ['a controller that two rooms claim', rooms => { rooms.push({ ...rooms[0], id: 'other-room', screen: undefined, sources: [] }); }, ['equipment-unclear']],
    ['a screen from an earlier generation', ([room]) => { room.screen.generation = 'generation-0'; }, ['screen-unconfirmed']],
    ['a screen this station does not serve', ([room]) => { room.screen.id = 'other-screen'; }, ['screen-elsewhere']],
    ['a workout at home', ([room]) => { room.activeHomeWorkoutIds = ['controller-1']; }, ['home-workout-active']],
  ])('names %s, and a take is refused there', async (_name, change, problems) => {
    const { see, studio, send } = await open();
    await studio.publish(({ rooms }) => change(rooms));
    expect((await see()).rooms[0].problems).toEqual(problems);
    if (problems[0] === 'screen-elsewhere') return;
    const { confirmation } = await send('/presentation', { ...studio.ref, programId: 'bike-ride' });
    await send('/takes', studio.selection(confirmation.reportDigest), 404);
  });

  it('names a sensor that cannot be used, and why', async () => {
    const { see, studio } = await open();
    await studio.publish(({ rooms: [room], programs }) => {
      room.sources[1].receiverIds = ['receiver-9'];
      room.activeHomeWorkoutIds = ['strap'];
      programs[0].approved = false;
    });
    const { rooms: [room], programs } = await see();
    expect(room.problems).toEqual([]);
    expect(room.sensors.map(({ problems }) => problems)).toEqual([['home-workout-active'], ['sensor-unclear']]);
    expect(programs[0].approved).toBe(false);
    await studio.publish(({ rooms: [changed] }) => { changed.activeHomeWorkoutIds = []; });
    await studio.disconnect();
    expect((await see()).rooms[0].sensors[0].unavailableReceivers).toEqual(['receiver-1']);
  });

  it('still shows the take when a list cannot be read', async () => {
    const filming = await open();
    const take = await startTake(filming);
    for (const file of ['equipment.json', 'programs.json']) writeFileSync(path.join(filming.studio.root, file), '{');
    const seen = await filming.see();
    expect([seen.rooms, seen.programs]).toEqual([null, null]);
    expect(seen.take).toMatchObject({ grantId: take.grantId, state: 'recording' });
  });

  it('holds no code, token, sensor number or registration at any point of a take', async () => {
    const filming = await open();
    const seen = [JSON.stringify(await filming.see())];
    const take = await startTake(filming);
    seen.push(JSON.stringify(await filming.see()));
    await filming.studio.publish(({ rooms: [room] }) => { room.healthy = false; });
    await take.read().expect(404);
    const { take: interrupted } = await filming.see();
    expect(interrupted).toMatchObject({ state: 'interrupted', interruption: { reason: expect.any(String) } });
    seen.push(JSON.stringify(interrupted));
    for (const text of seen) {
      expect(text).not.toMatch(/[a-f0-9]{64}|token|registration|endpoint|sourceKeys|48101|48102/i);
      expect(text).not.toContain(filming.studio.root);
    }
  });

  it.each([
    [{ displayAddress: 'https://screen.example/' }, { address: 'https://screen.example/', stationOnly: false }],
    [{ displayHost: '0.0.0.0' }, { address: null, stationOnly: false }],
  ])('gives the address to open on the filming screen: %j', async (change, expected) => {
    const { see } = await open({}, change);
    expect((await see()).display).toMatchObject(expected);
  });

  it('refuses an address that is more than an address', async () => {
    const { config } = await simulatedStudio(cleanups);
    for (const displayAddress of ['screen.example', 'ftp://screen.example/', 'http://popeye:spinach@screen.example/', 'http://screen.example/?code=1', 7]) {
      const { station, logger } = api({ ...config, displayAddress });
      expect(station, String(displayAddress)).toBeNull();
      expect(logger.error).toHaveBeenCalledWith('recording.config.invalid', expect.objectContaining({ error: expect.stringContaining('displayAddress') }));
    }
  });
});

describe('the workout a take leaves behind', () => {
  beforeEach(() => vi.useFakeTimers({ now: Date.now(), toFake: ['Date'] }));
  afterEach(() => vi.useRealTimers());

  const readings = { heartRate: second => 131 + second, cadence: second => 87 + second % 2 };

  async function film({ demo = () => true, saveWorkout = vi.fn(async () => ({ saved: true })) } = {}) {
    const studio = await simulatedStudio(cleanups);
    const logger = { info: vi.fn(), error: vi.fn() };
    const filming = await filmingStation({ studio, cleanups, logger, isDemoHousehold: demo, saveWorkout });
    const take = await startTake({ studio, ...filming });
    const events = () => [...logger.info.mock.calls, ...logger.error.mock.calls].filter(([event]) => event.startsWith('recording.workout.'));
    return { studio, logger, saveWorkout, take, events, ...filming };
  }

  it('is saved once when the take ends, however often it is ended and handed back', async () => {
    const { take, saveWorkout, events } = await film();
    const began = Date.now();
    await take.ride(30, readings);
    const receipt = await take.end();
    expect(receipt).toEqual({ takeId: 'take-1', grantId: take.grantId, generation: 'generation-1', blocked: true, sessionStatus: 'ended' });
    expect(saveWorkout).toHaveBeenCalledTimes(1);
    const [workout] = saveWorkout.mock.calls[0];
    expect(Object.keys(workout).sort()).toEqual(['cadence', 'endedAt', 'heartRate', 'participantId', 'startedAt', 'title']);
    expect(workout).toMatchObject({ participantId: 'popeye', title: 'Synthetic ride', startedAt: began, endedAt: began + 30_000 });
    expect(workout.heartRate.filter(Boolean)).toEqual([131, 134, 137, 140, 143, 146, 149, 152, 155, 158]);
    expect(workout.cadence.filter(Boolean)).toEqual([87, 88, 87, 88, 87, 88, 87, 88, 87, 88]);

    expect(await take.end()).toEqual(receipt);
    expect(await take.handback()).toMatchObject({ restored: true });
    await take.handback();
    expect(saveWorkout).toHaveBeenCalledTimes(1);
    expect(events()).toEqual([['recording.workout.saved', { instanceId: 'studio' }]]);
  });

  it('is never made outside the demo household', async () => {
    for (const demo of [undefined, () => false, () => 'yes']) {
      const saveWorkout = vi.fn();
      const { take, events } = await film({ demo: demo ?? (() => undefined), saveWorkout });
      await take.ride(9, readings);
      expect((await take.end()).sessionStatus).toBe('ended');
      expect(saveWorkout).not.toHaveBeenCalled();
      expect(events()).toEqual([]);
    }
  });

  it('is dropped if the household stops being the demo during the take', async () => {
    let demo = true;
    const { take, saveWorkout, events } = await film({ demo: () => demo });
    await take.ride(9, readings);
    demo = false;
    await take.end();
    expect(saveWorkout).not.toHaveBeenCalled();
    expect(events()).toEqual([['recording.workout.skipped', { instanceId: 'studio', reason: 'not-demo' }]]);
  });

  it.each([
    ['the screen closes', ({ take }) => take.detach()],
    ['the screen stops answering', () => forward(4_001)],
    ['the lease runs out', () => forward(121_000)],
    ['the station restarts', async f => {
      await f.station.close();
      Object.assign(f, await filmingStation({ studio: f.studio, cleanups, logger: f.logger, isDemoHousehold: () => true, saveWorkout: f.saveWorkout }));
    }],
  ])('is not made when %s, whether or not the operator then ends the take', async (_name, interrupt) => {
    const filming = await film();
    await filming.take.ride(30, readings);
    await interrupt(filming);
    await filming.send('/end', { ...filming.take.ref, grantId: filming.take.grantId, reason: 'operator-ended' });
    await filming.send('/handback', { generation: 'generation-1', grantId: filming.take.grantId, receivers: ['receiver-1'], operatorConfirmed: true });
    expect(filming.saveWorkout).not.toHaveBeenCalled();
    expect(filming.events()).toEqual([]);
  });

  it('starts empty for the next take', async () => {
    const filming = await film();
    await filming.take.ride(12, readings);
    await filming.take.detach();
    await filming.take.handback();
    const second = await startTake(filming, 'take-2');
    await second.ride(6, { heartRate: second => 99 + second, cadence: second => 60 + second });
    await second.end();
    expect(filming.saveWorkout).toHaveBeenCalledTimes(1);
    expect(filming.saveWorkout.mock.calls[0][0].heartRate).toEqual([99, null, null, 102, null, null]);
  });

  it('keeps every reading out of the logs and the take’s files, also when saving fails', async () => {
    const saveWorkout = vi.fn(async workout => { throw Object.assign(new Error('could not save ' + workout.heartRate.join()), { code: 'EIO' }); });
    const { take, studio, logger, events } = await film({ saveWorkout });
    const files = () => readdirSync(studio.root, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile())
      .map(entry => readFileSync(path.join(entry.parentPath, entry.name), 'utf8')).join('\n');
    await take.ride(30, readings);
    const during = files();
    expect((await take.end()).sessionStatus).toBe('ended');
    expect(events()).toEqual([['recording.workout.failed', { instanceId: 'studio', error: 'Error', code: 'EIO' }]]);
    for (const text of [during, files(), JSON.stringify([logger.info.mock.calls, logger.error.mock.calls])]) {
      expect(text).not.toMatch(/bpm|rpm|heartRate|cadence":\[|\b(131|134|137|140|143|146|149|152|155|158|87|88)\b/);
    }
  });

  it('is finished saving before the station has closed', async () => {
    let finish;
    const { take, station } = await film({ saveWorkout: () => new Promise(resolve => { finish = () => resolve({ saved: true }); }) });
    await take.ride(6, readings);
    const ending = take.end();
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    let closed = false;
    const closing = station.close().then(() => { closed = true; });
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(closed).toBe(false);
    finish();
    await Promise.all([ending, closing]);
  });
});
