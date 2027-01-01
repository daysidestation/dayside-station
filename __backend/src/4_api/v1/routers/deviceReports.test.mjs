// @vitest-environment node
import express from 'express';
import { Readable } from 'node:stream';
import request from 'supertest';
import { beforeEach, expect, it, vi } from 'vitest';
import { NodeApplicationScheduler } from '#adapters/scheduling/NodeApplicationScheduler.mjs';
import { DeviceReportService } from '#apps/devices/services/DeviceReportService.mjs';
import { DeviceRegistryService } from '#apps/devices/services/DeviceRegistryService.mjs';
import { createOperatorCheck, createStationOptions } from '#composition/modules/deviceCommands.mjs';
import { createDeviceUseLog } from '#adapters/logging/deviceUseLog.mjs';
import { stationRouter } from './device.mjs';
import { createFleetRouter } from './fleet.mjs';

const report = { protocol: 'device-report.v1', build: { id: 'b1' } };
let app, packages, reports, deviceCommands, pair, manifests, logger;

beforeEach(() => {
  pair = null;
  packages = { open: vi.fn((id, digest) => (id === 'den-tv' && digest === 'd1' ? { size: 3, stream: Readable.from([Buffer.from('abc')]) } : null)) };
  logger = { info: vi.fn(), warn: vi.fn() };
  reports = new DeviceReportService({ scheduler: new NodeApplicationScheduler() });
  deviceCommands = { run: vi.fn(async () => ({ state: 'done', result: 1 })) };
  manifests = { receive: vi.fn(() => true), list: vi.fn(() => ({ devices: [] })) };
  const registry = {
    verifyStation: async (credential, householdId) => ({ 'dss1~den': { kind: 'device', id: 'den-tv', householdId }, 'dss1~desk': { kind: 'device', id: 'den-desk', householdId } })[credential] ?? null,
    verify: async ({ credential }) => ({ 'dlsc1~op': { kind: 'service', id: 'device-operator' }, 'dlsc1~hub': { kind: 'service', id: 'playback-hub' } })[credential] ?? null,
  };
  // The whole report as one source, so nothing in it goes unnoticed.
  const deviceRegistry = new DeviceRegistryService({ scheduler: new NodeApplicationScheduler(), sources: [{ id: 'den-tv', name: 'Den TV', ours: true,
    read: () => { const heard = reports.latest('den-tv'); return heard && { ...heard.report, state: 'online', detail: JSON.stringify(heard.report) }; } }] });
  app = express();
  app.use(express.json(), (req, _res, next) => { req.householdId = 'home'; next(); });
  app.use('/api/v1/device/station', stationRouter(registry, createStationOptions({ reports, packages, manifests, logger, pairs: { answer: () => pair }, screens: { deviceOf: id => (id === 'den-desk' ? 'den-tv' : id) } })));
  app.use('/api/v1/fleet', createFleetRouter({ deviceRegistry, hardwareChecks: {}, deviceCommands, hardwareManifests: manifests,
    operatorOf: createOperatorCheck({ registry, householdId: 'home', identify: req => (req.get('test-admin') ? { actor: { id: 'a1' } } : null) }) }));
});

it('requires both hardware dependencies when reports enable station hardware', () => {
  expect(() => stationRouter({}, { reports })).toThrow(/hardware.request/);
  expect(() => stationRouter({}, { reports, hardware: { request: vi.fn() } })).toThrow(/hardware.access/);
});

const say = (credential, body) => request(app).post('/api/v1/device/station/report').set('Authorization', `Bearer ${credential}`).send(body);

it('takes a report from the screen whose session it is, and hands it its commands', async () => {
  await request(app).post('/api/v1/device/station/report').send({ report }).expect(401);
  await request(app).post('/api/v1/device/station/report').set('Cookie', '__Host-dayside_station=dss1~den').send({ report }).expect(401);
  await say('dss1~other', { report }).expect(401);
  await say('dss1~den', { report: { ...report, deviceId: 'gym' } }).expect(400, { ok: false, error: 'another_device' });
  await say('dss1~den', { report, wait: 0 }).expect(200, { commands: [] });
  expect(reports.latest('den-tv').report.build.id).toBe('b1');
  const answer = reports.send('den-tv', 'sound');
  const { body: { commands: [{ id, action }] } } = await say('dss1~den', { report, wait: 0 }).expect(200);
  expect(action).toBe('sound');
  await say('dss1~den', { report, wait: 0, results: [{ id, ok: true, result: { state: 'ok' } }] }).expect(200);
  expect(await answer).toEqual({ state: 'done', result: { state: 'ok' } });
});

it('keeps the hardware manifest of a report under the device, whichever of its screens sends it', async () => {
  const manifest = { schema: 'hardware-manifest.v1', interfaces: {} };
  await say('dss1~den', { report, wait: 0 }).expect(200);
  expect(manifests.receive).not.toHaveBeenCalled();
  await say('dss1~den', { report: { ...report, deviceId: 'gym', manifest }, wait: 0 }).expect(400);
  expect(manifests.receive).not.toHaveBeenCalled();
  await say('dss1~den', { report: { ...report, manifest }, wait: 0 }).expect(200);
  await say('dss1~desk', { report: { ...report, manifest }, wait: 0 }).expect(200);
  expect(manifests.receive.mock.calls).toEqual([['home', 'den-tv', manifest], ['home', 'den-tv', manifest]]);
  manifests.receive.mockReturnValue(false);
  await say('dss1~den', { report: { ...report, manifest: 'broken' }, wait: 0 }).expect(200);
});

it('never shows a manifest, which holds addresses, in the ordinary device list', async () => {
  const items = [{ key: 'ethernet:02:00:00:00:00:01', basis: 'id', type: 'adapter', connected: true }];
  await say('dss1~den', { report: { ...report, manifest: { schema: 'hardware-manifest.v1', interfaces: { ethernet: { state: 'read', items } } } }, wait: 0 }).expect(200);
  const { text } = await request(app).get('/api/v1/fleet/devices').expect(200);
  expect(text).toContain('"b1"');
  expect(text).not.toMatch(/manifest|02:00:00/);
});

it('answers a report with its commands when its manifest cannot be kept', async () => {
  manifests.receive.mockImplementation(() => { throw new TypeError('broken list'); });
  const answer = reports.send('den-tv', 'sound');
  const send = () => say('dss1~den', { report: { ...report, manifest: {} }, wait: 0 }).expect(200);
  const { body: { commands: [{ id, action }] } } = await send();
  expect(action).toBe('sound');
  await say('dss1~den', { report, wait: 0, results: [{ id, ok: true }] }).expect(200);
  expect(await answer).toMatchObject({ state: 'done' });
  await send();
  expect(logger.warn.mock.calls).toEqual([['hardware.manifest.not-kept', { deviceId: 'den-tv', error: 'TypeError' }]]);
});

it('takes commands only from an administrator or the operator key', async () => {
  const tell = (headers = {}) => request(app).post('/api/v1/fleet/den-tv/commands').set(headers).send({ action: 'reload' });
  await tell().expect(401, { ok: false, error: 'operator_required' });
  await tell({ Authorization: 'Bearer dlsc1~hub' }).expect(401);
  await tell({ Authorization: 'Bearer dlsc1~op' }).expect(200, { ok: true, state: 'done', result: 1 });
  await tell({ 'test-admin': '1' }).expect(200);
  expect(deviceCommands.run.mock.calls.map(([{ by, interrupt }]) => [by, interrupt])).toEqual([['service:device-operator', false], ['account:a1', false]]);
  deviceCommands.run.mockResolvedValue({ state: 'in_use', reason: 'It is playing a film' });
  await tell({ 'test-admin': '1' }).expect(409, { ok: false, state: 'in_use', reason: 'It is playing a film' });
});

it('lists hardware only for an administrator or the operator key', async () => {
  const read = (headers = {}) => request(app).get('/api/v1/fleet/hardware').set(headers);
  for (const headers of [{}, { Authorization: 'Bearer dlsc1~hub' }, { Authorization: 'Bearer dss1~den' }]) {
    await read(headers).expect(401, { ok: false, error: 'operator_required' });
  }
  expect(manifests.list).not.toHaveBeenCalled();
  for (const headers of [{ Authorization: 'Bearer dlsc1~op' }, { 'test-admin': '1' }]) {
    await read(headers).expect('Cache-Control', 'private, no-store').expect(200, { ok: true, devices: [] });
  }
  expect(manifests.list.mock.calls).toEqual([['home'], ['home']]);
});

it('reads use from the page log, for a real device id only', async () => {
  const rows = [{ _msg: 'piano.exercise-observation' }];
  const query = vi.fn(async () => rows);
  const lastUse = createDeviceUseLog(query);
  expect(await lastUse('den-tv', 300_000)).toBe('piano');
  expect(query.mock.calls[0][0]).toContain('_time:300s "context.deviceId":="den-tv"');
  rows[0] = { _msg: 'chord.identify' };
  expect(await lastUse('den-tv', 1)).toBe('piano');
  expect(query.mock.calls[1][0]).toContain('chord[.]identify');
  rows[0] = { _msg: 'numpad.key' };
  expect(await lastUse('den-tv', 1)).toBe('the keypad or remote');
  rows.length = 0;
  expect(await lastUse('den-tv', 1)).toBeNull();
  await expect(lastUse('a" or *', 1)).rejects.toThrow();
});

it('tells a screen of a pair whether it is in charge, at once when that is news', async () => {
  const lead = (value, state = 'on') => ({ lead: value, other: 'den-desk', displays: [{ id: 'tv', state }] });
  pair = lead(true);
  const took = async (seen, wait) => { const from = Date.now(); const { body } = await say('dss1~den', { report, wait, seen }).expect(200); return [body, Date.now() - from]; };
  const [first, soon] = await took({ lead: null, displays: [] }, 20);
  expect([first, soon < 1000]).toEqual([{ commands: [], lead: true, displays: [{ id: 'tv', state: 'on' }] }, true]);
  // One that keeps saying the old thing is held like any other, or it would call without a pause.
  expect((await took({ lead: null, displays: [] }, 1))[1]).toBeGreaterThan(900);
  const held = took(first, 20);
  await vi.waitFor(() => { pair = lead(false, 'off'); reports.nudge('den-tv'); return new Promise(done => setTimeout(done, 100)); });
  const [changed, waited] = await held;
  expect([changed.lead, changed.commands, waited < 5000]).toEqual([false, [], true]);
});

it('gives a paired screen the package that was sent for it, and nobody else', async () => {
  const fetchPackage = (credential, digest = 'd1') => request(app).post('/api/v1/device/station/package').set('Authorization', `Bearer ${credential}`).send({ digest });
  const got = await fetchPackage('dss1~den').expect(200).expect('Content-Type', /octet-stream/).buffer(true);
  expect(got.body.toString()).toBe('abc');
  await fetchPackage('dss1~desk').expect(404);
  await fetchPackage('dss1~den', 'other').expect(404);
  await fetchPackage('dss1~nobody').expect(401);
  await request(app).post('/api/v1/device/station/package').set('Cookie', '__Host-dayside_station=dss1~den').send({ digest: 'd1' }).expect(401);
});
