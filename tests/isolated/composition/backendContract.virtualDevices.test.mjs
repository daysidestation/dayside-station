// @vitest-environment node
// The virtual devices' addresses: declared as they answer, and for administrators only.
import express from 'express';
import request from 'supertest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createAdminRecheck } from '#composition/starterLibrary.mjs';
import { virtualHouse } from '../virtual-hardware/virtualHouse.mjs';
import { backendArea } from './backendContractFixture.mjs';

// Each case walks real files or compiles the contract: on a busy host that can exceed the default limit.
vi.setConfig({ testTimeout: 120_000 });

const at = '/api/v1/admin/virtual-devices';
const allowed = async () => ({ allowed: true });
let house;
beforeEach(async () => { house = await virtualHouse(); });
afterEach(() => house.close());
const body = (value) => (call) => call.send(value);
const ride = { device: 'bike-spinach-cycle', action: 'pedal', values: { rpm: 80 }, visitor: 'one' };

it('answers an administrator with the grants as declared, and nobody else', async () => {
  const spies = ['state', 'run', 'stop', 'setFault'].map((name) => vi.spyOn(house.hardware, name));
  const area = await backendArea({ paths: [at], count: 6, mount: (app) => { app.use(at, house.createRouter({ checkAuthority: allowed })); } });
  await area.guard('admin.virtual-devices.read', (client) => client.get(`${at}/state`), { account: 'admin', spies: [spies[0]], without: ['admin.virtual-devices.write'] });
  await area.guard('admin.virtual-devices.write', (client) => client.post(`${at}/run`).send(ride), { account: 'admin', spies: [spies[1]], without: ['admin.virtual-devices.read'] });
  const post = (path, value, status = 200) => area.allowed('admin', 'post', `${at}/${path}`, { build: body(value), status });
  expect((await post('run', ride)).body.running).toMatchObject([{ label: 'The Spinach Cycle: pedal', visitor: 'one' }]);
  await post('run', { sequence: 'race-of-two' });
  await post('run', { ...ride, values: { rpm: 900 } }, 400);
  await post('run', { ...ride, device: 'nothing' }, 404);
  house.settings.services.homeassistant = { default: 'http://home.example.test' };
  await post('run', ride, 409);
  await post('fault', { device: ride.device, fault: 'stale' }, 409);
  delete house.settings.services.homeassistant;
  await post('fault', { device: ride.device, fault: 'stale' });
  await post('fault', { device: ride.device, fault: 'on fire' }, 400);
  await post('fault', { device: 'nothing', fault: 'stale' }, 404);
  await post('run', { scene: 'nothing' }, 404);
  const { running } = (await post('run', { scene: 'family-race' })).body;
  const { id: scene } = running.find((each) => each.scene === 'family-race');
  expect((await post('next', { run: scene, cue: 0 })).body.running).toContainEqual(expect.objectContaining({ scene: 'family-race', cue: 1 }));
  await post('next', { run: 'run-99', cue: 0 }, 404);
  await area.allowed('admin', 'get', `${at}/state`);
  expect((await post('stop', {})).body).toMatchObject({ running: [] });
  area.complete();
});

it('asks the stored account itself, like the Director', async () => {
  const roles = { sysadmin: { apps: ['*'] }, member: { apps: ['home'] } };
  const recheck = createAdminRecheck({ roles, sessions: { isActive: () => true }, accounts: { getAccount: async () => ({ roles: ['member'] }) } });
  const as = (who) => request(express().use(express.json(), (req, _res, next) => { Object.assign(req, who); next(); }, house.createRouter({ checkAuthority: recheck })));
  for (const [who, status] of [[{ user: { sub: 'popeye' } }, 403], [{ roles: [] }, 401]]) {
    for (const call of [as(who).get('/state'), as(who).post('/run').send(ride), as(who).post('/next').send({ run: 'run-1', cue: 0 }), as(who).post('/stop'), as(who).post('/fault').send({ device: ride.device })]) await call.expect(status);
  }
  expect(house.heard).toEqual([]);
  await as({ roles: ['sysadmin'] }).get('/state').expect(200);
});

it('stops nothing when the run it is asked to stop has no readable name', async () => {
  const http = request(express().use(express.json(), house.createRouter({ checkAuthority: allowed })));
  await http.post('/run').send(ride).expect(200);
  for (const run of [7, ['run-1'], 'run-99', 'x'.repeat(100)]) expect((await http.post('/stop').send({ run })).body.running).toHaveLength(1);
  expect((await http.post('/stop').send({})).body.running).toHaveLength(0);
});
