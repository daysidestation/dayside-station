import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';
import { routerFixture } from '../../../tests/_lib/api-contract/routerFixture.mjs';
import { errorHandlerMiddleware } from '#system/http/middleware/index.mjs';
import { createLocalFileResource } from '#system/http/streamFile.mjs';
import { createCameraRouter } from './server/api/camera.mjs';
import { CameraService } from './server/application/CameraService.mjs';

const base = '/api/v1/camera', porch = base + '/porch', route = base + '/{id}';
const logger = { debug() {}, info() {}, warn() {}, error() {} };
let directory;
beforeEach(() => { directory = fs.mkdtempSync(path.join(os.tmpdir(), 'camera-contract-')); });
afterEach(() => fs.rmSync(directory, { recursive: true, force: true }));

/** Every camera port is a spy. The bytes are made up and no camera or stream is reached. */
async function camera() {
  const file = path.join(directory, 'clip.mp4');
  fs.writeFileSync(file, 'example video');
  const summary = { id: 'porch', host: 'camera.example', manufacturer: 'Example', model: 'Model 1', capabilities: ['snapshot', 'live'], streams: ['sub'], homeassistant: {} };
  const ports = {
    listCameras: vi.fn(() => [summary]), getCamera: id => id === 'porch' ? summary : null,
    fetchSnapshot: vi.fn(async () => ({ buffer: Buffer.from('example picture'), contentType: 'image/jpeg' })), getStreamUrl: () => 'rtsp://camera.example/sub',
    ensureStream: vi.fn(), readPlaylist: vi.fn(async () => '#EXTM3U\n'), readSegment: vi.fn(async () => Buffer.from('example piece')),
    touch: vi.fn(), stop: vi.fn(), stopAll: vi.fn(), isActive: () => true,
    getDetectionState: vi.fn(async () => ({ detections: [{ type: 'person', active: true }], motion: true })),
    listControls: vi.fn(async () => [{ id: 'floodlight', type: 'light', label: 'Floodlight', name: 'Porch light', state: 'off', lastChanged: null }]),
    executeControl: vi.fn(async () => ({ ok: true })),
    listClips: vi.fn(async () => [{ start: '2030-01-05T08:00:00.000Z', end: '2030-01-05T08:00:20.000Z', name: 'clip-1.mp4', labels: [] }]),
    openClip: vi.fn(async () => createLocalFileResource(file, { mimeType: 'video/mp4' })),
    received: vi.fn(),
  };
  const mount = app => {
    app.use(base, createCameraRouter({ logger, cameraEvents: { received: ports.received },
      cameraService: new CameraService({ gateway: ports, streamAdapter: ports, stateGateway: ports, controlGateway: ports, clipLibrary: ports, logger }) }));
    app.use(errorHandlerMiddleware());
  };
  const fixture = await routerFixture({ owner: '__app_modules/household/camera', count: 19, owned: row => row.operation.split(' ')[1].startsWith(base), mount });
  const touched = () => Object.values(ports).filter(port => port.mock?.calls.length).length;
  return { ...fixture, ports, touched, mount };
}

/** The same router for a paired service. The household policy and the credential must both name the camera. */
async function paired(mount) {
  const bell = { kind: 'service', id: 'bell' };
  const allow = id => ({ id: 'event.' + id, action: 'camera.event.write', effect: 'allow', scope: 'resource', resource: { type: 'camera', id }, grantee: bell });
  const held = { policy: [], credential: [], person: false };
  const catalog = new ActionCatalog([]);
  const runtime = { catalog, routes: { enabledFor: () => true }, accessService: new AccessService({ catalog, memberships: {}, clock: () => 1, audit: () => true,
    policies: { read: householdId => ({ householdId, revision: 1, grants: held.policy.map(allow) }) } }) };
  const { result } = await captureExpressAssembly({ Router: express.Router, catalog, policyRuntime: () => ({ runtime, primary: 'home', enforce: true }),
    assemble() {
      const app = express();
      app.use(express.json(), (req, _res, next) => {
        req.householdId = 'home';
        if (held.person) req.authIdentity = { householdId: 'home', actor: { kind: 'account', id: 'member' }, session: { id: 'session' }, evidence: [] };
        req.verifyWorkload = async () => ({ ...bell, householdId: 'home', credentialId: 'bell-credential', version: 1, grants: held.credential.map(allow) });
        next();
      });
      mount(app);
      return app;
    } });
  return { held, send: (id, input) => request(result).post(base + '/' + id + '/event').send(input), http: request(result) };
}

const reads = ['', '/porch/snap', '/porch/live/stream.m3u8', '/porch/live/one.ts', '/porch/clips?day=2030-01-05', '/porch/clips/file?name=clip-1.mp4', '/porch/state', '/porch/controls'];

it('shows cameras only to a member holding the camera read grant', async () => {
  const { as, grant, valid, state, ports, touched } = await camera();
  const member = as('member');
  for (const read of reads) {
    await as(null).get(base + read).expect(401);
    await member.get(base + read).expect(403);
    await member.head(base + read).expect(403);
  }
  expect(touched()).toBe(0);
  grant('camera.read');
  valid('get', base, await member.get(base).expect(200));
  valid('get', route + '/clips', await member.get(porch + '/clips?day=2030-01-05').expect(200));
  valid('get', route + '/state', await member.get(porch + '/state').expect(200));
  valid('get', route + '/controls', await member.get(porch + '/controls').expect(200));
  for (const [read, type, text] of [['/snap', /^image\/jpeg/, 'example picture'], ['/live/one.ts', /^video\/mp2t/, 'example piece'], ['/clips/file?name=clip-1.mp4', /^video\/mp4/, 'example video'], ['/live/stream.m3u8', /^application\/vnd\.apple\.mpegurl/, '#EXTM3U\n']]) {
    const response = await member.get(porch + read).buffer(true).parse((res, done) => { const parts = []; res.on('data', part => parts.push(part)); res.on('end', () => done(null, Buffer.concat(parts))); }).expect(200).expect('Content-Type', type);
    expect(response.body.toString()).toBe(text);
  }
  await member.get(porch + '/clips/file?name=clip-1.mp4').set('Range', 'bytes=0-6').expect(206);
  for (const read of reads) await member.head(base + read).expect(200);
  // Watching never moves or stops a camera.
  await member.post(porch + '/controls/floodlight').send({ action: 'on' }).expect(403);
  await member.delete(porch + '/live').expect(403);
  expect(ports.executeControl).not.toHaveBeenCalled();
  expect(ports.stop).not.toHaveBeenCalled();
  state.current = false;
  ports.fetchSnapshot.mockClear();
  for (const read of reads) await member.get(base + read).expect(403);
  expect(ports.fetchSnapshot).not.toHaveBeenCalled();
});

it('answers a missing camera, a bad request and an unreachable camera as declared', async () => {
  const { as, grant, valid, ports } = await camera();
  const member = as('member');
  grant('camera.read');
  for (const read of ['/snap', '/live/stream.m3u8', '/clips', '/clips/file', '/state', '/controls']) valid('get', route + read, await member.get(base + '/unknown' + read).expect(404));
  valid('get', route + '/clips', await member.get(porch + '/clips?day=today').expect(400));
  valid('get', route + '/clips/file', await member.get(porch + '/clips/file').expect(400));
  valid('get', route + '/live/{segment}', await member.get(porch + '/live/notes.txt').expect(400));
  ports.readSegment.mockResolvedValueOnce(null);
  valid('get', route + '/live/{segment}', await member.get(porch + '/live/two.ts').expect(404));
  ports.fetchSnapshot.mockResolvedValueOnce(null);
  valid('get', route + '/snap', await member.get(porch + '/snap').expect(502));
  ports.readPlaylist.mockRejectedValueOnce(new Error('did not start'));
  valid('get', route + '/live/stream.m3u8', await member.get(porch + '/live/stream.m3u8').expect(502));
  ports.openClip.mockRejectedValueOnce(new Error('not copied'));
  valid('get', route + '/clips/file', await member.get(porch + '/clips/file?name=clip-1.mp4').expect(502));
  ports.getDetectionState.mockRejectedValueOnce(new Error('no answer'));
  valid('get', route + '/state', await member.get(porch + '/state').expect(500));
});

it('moves or stops a camera only for a member holding the control grant', async () => {
  const { as, grant, valid, state, ports } = await camera();
  const member = as('member'), control = porch + '/controls/floodlight';
  await as(null).post(control).send({ action: 'on' }).expect(401);
  await as(null).delete(porch + '/live').expect(401);
  await member.post(control).send({ action: 'on' }).expect(403);
  await member.delete(porch + '/live').expect(403);
  expect(ports.executeControl).not.toHaveBeenCalled();
  expect(ports.stop).not.toHaveBeenCalled();
  grant('camera.control');
  valid('post', route + '/controls/{controlId}', await member.post(control).send({ action: 'on' }).expect(200));
  expect(ports.executeControl.mock.calls).toEqual([['porch', 'floodlight', 'on']]);
  valid('post', route + '/controls/{controlId}', await member.post(control).send({ action: 'explode' }).expect(400));
  valid('post', route + '/controls/{controlId}', await member.post(base + '/unknown/controls/floodlight').send({ action: 'on' }).expect(404));
  valid('delete', route + '/live', await member.delete(porch + '/live').expect(200));
  expect(ports.stop.mock.calls).toEqual([['porch']]);
  // Controlling does not open the picture.
  await member.get(porch + '/snap').expect(403);
  state.current = false;
  await member.post(control).send({ action: 'on' }).expect(403);
  await member.delete(porch + '/live').expect(403);
  expect(ports.executeControl).toHaveBeenCalledTimes(1);
  expect(ports.stop).toHaveBeenCalledTimes(1);
});

it('accepts a camera event only from a paired service granted that camera', async () => {
  const { as, grant, valid, ports, mount } = await camera();
  const ring = { event: 'ring' }, event = route + '/event';
  // A person is refused even with the grant.
  await as(null).post(porch + '/event').send(ring).expect(401);
  grant('camera.event.write');
  await as('member').post(porch + '/event').send(ring).expect(401);
  const { held, send, http } = await paired(mount);
  await send('porch', ring).expect(403);
  Object.assign(held, { policy: ['porch'], credential: ['garden'] });
  await send('porch', ring).expect(403);
  Object.assign(held, { policy: ['garden'], credential: ['porch'] });
  await send('porch', ring).expect(403);
  Object.assign(held, { policy: ['porch'], credential: ['porch'], person: true });
  await send('porch', ring).expect(403);
  held.person = false;
  await send('porch', { ...ring, household: 'away' }).expect(403);
  expect(ports.received).not.toHaveBeenCalled();
  expect(valid('post', event, await send('porch', ring).expect(200)).topic).toBe('doorbell');
  expect(ports.received.mock.calls).toEqual([['porch', 'doorbell', 'ring']]);
  valid('post', event, await send('porch', {}).expect(400));
  Object.assign(held, { policy: ['shed'], credential: ['shed'] });
  valid('post', event, await send('shed', ring).expect(404));
  // The service credential opens nothing else, and a withdrawn grant stops the next event.
  await http.get(porch + '/snap').expect(401);
  await http.post(porch + '/controls/floodlight').send({ action: 'on' }).expect(401);
  held.policy = [];
  await send('porch', ring).expect(403);
  expect(ports.fetchSnapshot).not.toHaveBeenCalled();
  expect(ports.executeControl).not.toHaveBeenCalled();
  expect(ports.received).toHaveBeenCalledTimes(1);
});
