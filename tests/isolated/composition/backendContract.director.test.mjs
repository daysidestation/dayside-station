// @vitest-environment node
// The Director: in the demo household only, for administrators only, one start at a time.
import { observeOutcome } from '../../_lib/api-contract/observeOutcome.mjs';
import express from 'express';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createAuthRouter } from '#api/v1/routers/auth.mjs';
import { createAdminRouter } from '#api/v1/routers/admin/index.mjs';
import { createAdminDirectorRouter, createDemoResetRouter } from '#api/v1/routers/admin/director.mjs';
import { DemoDirector } from '#apps/admin/DemoDirector.mjs';
import { createDemoDirectorRouter } from '#composition/demoDirector.mjs';
import { createAdminRecheck } from '#composition/starterLibrary.mjs';
import { backendArea, logger } from './backendContractFixture.mjs';

// Each case walks real files or compiles the contract: on a busy host that can exceed the default limit.
vi.setConfig({ testTimeout: 120_000 });

const at = '/api/v1/admin/director';
const RIDE = { id: 'popeye-one-ride-short', title: 'Popeye is one ride short', who: 'popeye', open: '/fitness', next: 'Finish a ride.' };
const making = { id: 'one', pid: 7, moment: RIDE.id, title: RIDE.title, startedAt: '2026-12-23T10:00:00.000Z', endedAt: null, state: 'making' };
const allowed = async () => ({ allowed: true });
let last; let take; let moments;
beforeEach(() => {
  last = null; take = null;
  moments = { list: vi.fn(async () => [RIDE]), progress: vi.fn(async () => ({ current: null, last })), start: vi.fn(async () => { last = making; return true; }) };
});
const router = (checkAuthority = allowed) => createAdminDirectorRouter({ checkAuthority,
  director: new DemoDirector({ moments, nameOf: () => 'Popeye', readTake: async () => { if (take instanceof Error) throw take; return take; }, logger }) });
const plain = (checkAuthority) => request(express().use(express.json(), router(checkAuthority)));
const start = (body = { moment: RIDE.id }) => call => call.send(body);

it('answers an administrator with the grants as declared, and nobody else', async () => {
  const reset = vi.fn(() => true);
  const demoReset = { checkAuthority: allowed, request: reset };
  const confirm = call => call.send({ challenge: 'sample', confirmation: 'RESET DEMO' });
  const area = await backendArea({ paths: [at], count: 6, mount: app => {
    app.use(at, router(), createDemoResetRouter({ demoReset }));
  } });
  const resetId = 'admin.director.reset.post';
  observeOutcome(resetId, 'invalid-context', await confirm(area.as(null).post(at + '/reset')).expect(401));
  observeOutcome(resetId, 'denied', await confirm(area.as('admin').post(at + '/reset')).expect(403));
  expect(reset).not.toHaveBeenCalled();
  await area.guard('admin.director.write', client => confirm(client.post(at + '/reset')), { account: 'admin', spies: [reset], without: ['admin.director.read'] });
  const accepted = await area.allowed('admin', 'post', at + '/reset', { build: confirm, status: 202 });
  expect(observeOutcome(resetId, 'positive', accepted).body).toEqual({ restarting: true });
  expect(reset).toHaveBeenCalledTimes(1);
  await area.guard('admin.director.read', client => client.get(at + '/moments'), { account: 'admin', spies: [moments.list], without: ['admin.director.write'] });
  await area.guard('admin.director.write', client => start()(client.post(at + '/start')), { account: 'admin', spies: [moments.start], without: ['admin.director.read'] });
  expect((await area.allowed('admin', 'get', at + '/moments')).body.moments).toEqual([{ ...RIDE, who: { id: 'popeye', name: 'Popeye' } }]);
  expect((await area.allowed('admin', 'get', at + '/status')).body).toEqual({ current: null, last: null, take: null });
  const { pid: _pid, ...shown } = making;
  expect((await area.allowed('admin', 'post', at + '/start', { build: start(), status: 202 })).body.last).toEqual(shown);
  await area.allowed('admin', 'post', at + '/start', { build: start(), status: 409 });
  await area.allowed('admin', 'post', at + '/start', { build: start({ moment: 'other' }), status: 400 });
  last = null;
  moments.start.mockResolvedValueOnce(false);
  await area.allowed('admin', 'post', at + '/start', { build: start(), status: 500 });
  last = { ...making, state: 'off', endedAt: making.startedAt, reason: 'It needs ffmpeg.' };
  await area.allowed('admin', 'get', at + '/status');
  area.complete();
});

it('asks the stored account itself, like the other Admin routes', async () => {
  const roles = { sysadmin: { apps: ['*'] }, member: { apps: ['home'] } };
  const recheck = createAdminRecheck({ roles, sessions: { isActive: () => true }, accounts: { getAccount: async () => ({ roles: ['member'] }) } });
  const as = who => request(express().use(express.json(), (req, _res, next) => { Object.assign(req, who); next(); }, router(recheck)));
  for (const [who, status] of [[{ user: { sub: 'popeye' } }, 403], [{ roles: [] }, 401]]) {
    for (const call of [as(who).get('/moments'), as(who).get('/status'), as(who).post('/start').send({ moment: RIDE.id })]) await call.expect(status);
  }
  expect(moments.start).not.toHaveBeenCalled();
  // The house network is an administrator without signing in.
  await as({ roles: ['sysadmin'] }).get('/status').expect(200);
});

it('starts only a moment from the list', async () => {
  for (const moment of ['other', '../finish', '', null, 7, ['popeye-one-ride-short'], { id: RIDE.id }]) {
    await plain().post('/start').send({ moment }).expect(400).expect(({ body }) => expect(body.code).toBe('unknown_moment'));
  }
  await plain().post('/start').expect(400);
  expect(moments.start).not.toHaveBeenCalled();
});

it('begins one start when two people ask at once', async () => {
  const http = plain();
  const answers = await Promise.all([http.post('/start').send({ moment: RIDE.id }), http.post('/start').send({ moment: RIDE.id })]);
  expect(answers.map(({ status }) => status).sort()).toEqual([202, 409]);
  expect(moments.start).toHaveBeenCalledTimes(1);
});

it('starts nothing during a recording take, or when the take cannot be read', async () => {
  for (const each of [{ state: 'recording', open: true }, new Error('locked')]) {
    take = each;
    await plain().post('/start').send({ moment: RIDE.id }).expect(409).expect(({ body }) => expect(body.code).toBe('take_open'));
  }
  expect((await plain().get('/status')).body.take).toEqual({ state: 'unknown', open: true });
  expect(moments.start).not.toHaveBeenCalled();
  take = { state: 'ended', open: false };
  await plain().post('/start').send({ moment: RIDE.id }).expect(202);
});

let dataDir;
afterEach(() => { if (dataDir) rmSync(dataDir, { recursive: true }); dataDir = null; });
it('does not exist in an ordinary household', async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'ordinary-'));
  mkdirSync(join(dataDir, 'household'));
  const make = () => createDemoDirectorRouter({ dataDir, mediaDir: dataDir, nameOf: id => id, checkAuthority: allowed, logger });
  const admin = () => request(express().use('/api/v1/admin', createAdminRouter({ directorRouter: make(), logger, listManagementService: {}, yamlConfigFileService: {}, appsConfigService: {},
    schedulerAdminService: {}, integrationsQueryService: {}, householdAdminService: {}, adminImageService: {}, adminArtService: { listWorks() {}, patchWork() {} } })));
  const answers = async () => {
    const http = admin();
    // One at a time: they share a listener, and the first answer closes it under the others.
    return [(await http.get(at + '/moments')).status, (await http.get(at + '/status')).status,
      (await http.post(at + '/start').send({ moment: RIDE.id })).status, (await http.post(at + '/reset')).status];
  };
  expect(make()).toBeNull();
  expect(await answers()).toEqual([404, 404, 404, 404]);
  writeFileSync(join(dataDir, 'demo-seed.marker'), 'something else\n');
  expect(make()).toBeNull();
  writeFileSync(join(dataDir, 'demo-seed.marker'), 'dayside-demo-seed-v1\n');
  const enabled = await answers();
  expect(enabled.slice(0, 2)).toEqual([200, 200]);
  expect(enabled[3]).toBe(404);
});

it('tells the page that this is the demo, and says nothing about it elsewhere', async () => {
  const context = async options => (await request(express().use(createAuthRouter({ ...options, logger, jwtConfig: {},
    authService: { needsSetup: () => false }, authPublicContext: { get: () => ({ householdId: 'home' }) } }))).get('/context')).body;
  expect(await context({ demo: true })).toMatchObject({ demo: true });
  expect(await context({ demo: false })).not.toHaveProperty('demo');
  expect(await context({})).not.toHaveProperty('demo');
});
