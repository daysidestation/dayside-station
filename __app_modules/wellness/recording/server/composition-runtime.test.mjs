// The whole recording runtime against simulated receivers: real scanner and
// monitor classes, real private sockets, fake radios.
import { EventEmitter } from 'node:events';
import fs, { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import path from 'node:path';
import express from 'express';
import { JSDOM } from 'jsdom';
import supertest from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ANTPlusManager } from '../../fitness/services/fitness-controller/src/ant.mjs';
import { BLEManager } from '../../fitness/services/fitness-controller/src/ble.mjs';
import { createDataPathHealth, createFitnessDataBroadcaster } from '../../fitness/services/fitness-controller/src/dataPathHealth.mjs';
import { createFitnessReceiverControl, createReceiverAcquisitionClient } from '../../fitness/services/fitness-controller/src/receiverControl.mjs';
import { createRecordingHttp } from './composition-http.mjs';
import {
  createRecordingRuntime, listenRecordingRuntime, provisionRecordingRuntime, publishRecordingRuntimeInputs,
} from './composition-runtime.mjs';

const STRAP = '00:00:00:00:00:05';
const receivers = ['receiver-1', 'receiver-2', 'ble-receiver'];
const cleanups = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function postSample(root, body) {
  const payload = JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = request({ socketPath: path.join(root, 'samples.sock'), method: 'POST', agent: false, headers: {
      'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload),
    } }, res => { res.resume(); resolve(res.statusCode); });
    req.on('error', reject);
    req.end(payload);
  });
}

async function station({ stockScanner = false, portHooks = {}, participantId = 'popeye' } = {}) {
  const base = realpathSync(mkdtempSync('/tmp/rt-'));
  cleanups.push(() => rmSync(base, { recursive: true, force: true }));
  const root = path.join(base, 'control');
  mkdirSync(root, { mode: 0o700 });
  const recording = { mode: 'synthetic', root, participantId };
  provisionRecordingRuntime(recording, { instanceId: 'studio', generation: 'generation-one' });

  const equipment = { version: 1, mode: 'synthetic', rooms: [{
    id: 'garage', healthy: true, activeHomeWorkoutIds: [],
    controller: { id: 'controller-1', paired: true, bootId: 'boot-one' },
    screen: { id: 'garage-screen', confirmed: true, instanceId: 'studio', generation: 'generation-one' },
    sources: [
      { id: 'strap', kind: 'heart-rate', receiverIds: receivers },
      { id: 'bike', kind: 'cadence', receiverIds: ['receiver-1', 'receiver-2'] },
    ],
    receiverIds: receivers,
  }] };
  const topology = { version: 1,
    collectors: { first: { 'ant:0': 'receiver-1', 'ble:hr-scan': 'ble-receiver' }, second: { 'ant:0': 'receiver-2' } },
    sources: { strap: [{ transport: 'ant', deviceId: 101 }, { transport: 'ble', address: STRAP }], bike: [{ transport: 'ant', deviceId: 102 }] },
  };
  const programs = { version: 1, programs: [
    { id: 'bike-ride', title: 'Synthetic cadence practice', durationSeconds: 1200, approved: true },
    { id: 'draft-ride', title: 'Draft', durationSeconds: 60, approved: false },
  ] };
  const input = (name, value) => {
    const file = path.join(base, name);
    writeFileSync(file, JSON.stringify(value), { mode: 0o600 });
    return file;
  };
  const publish = ({ equipment, topology, programs }) => publishRecordingRuntimeInputs(recording, {
    ...(equipment && { equipmentFile: input('equipment.json', equipment) }),
    ...(topology && { topologyFile: input('topology.json', topology) }),
    ...(programs && { programsFile: input('programs.json', programs) }),
  });
  await publish({ equipment, topology, programs });

  let offset = 0;
  const now = () => Date.now() + offset;
  const client = createReceiverAcquisitionClient(root);
  const saveWorkout = vi.fn(async () => {});
  const runtime = createRecordingRuntime({ recording, now, saveWorkout, receiverPort: {
    ...client,
    async stopHomeDelivery(...args) {
      const ack = await client.stopHomeDelivery(...args);
      await portHooks.onStop?.(ack);
      return ack;
    },
  } });
  const listener = await listenRecordingRuntime({ recording, runtime, instanceId: 'studio', checkEveryMs: 25 });
  cleanups.push(() => listener.close());

  const homeFrames = [];
  const health = createDataPathHealth({ bootId: 'fixture' });
  const broadcast = control => createFitnessDataBroadcaster({
    health, openState: 1, homeAdmission: control.homeAdmission,
    getSocket: () => ({ readyState: 1, send(frame, done) { homeFrames.push(JSON.parse(frame)); done(); } }),
  });
  vi.spyOn(console, 'log').mockImplementation(() => {});

  async function collector(id) {
    const control = createFitnessReceiverControl({ root, collectorId: id, now });
    cleanups.push(() => control.close());
    await control.listen();
    const device = { control };
    device.addScanner = async (index = 0) => {
      const channel = Object.assign(new EventEmitter(), { fresh: new Map(), async startScanner() { return true; } });
      const ant = new ANTPlusManager(broadcast(control), { ...control, ...(!stockScanner && {
        acquireHomeSource({ deviceId, observe }) {
          if (channel.unavailable) throw new Error('Fixture subscription unavailable');
          channel.fresh.set(deviceId, observe);
          return () => { if (channel.fresh.get(deviceId) === observe) channel.fresh.delete(deviceId); };
        },
      }) });
      await ant.setupSensorScanning({ getChannel: () => channel }, index, {});
      return channel;
    };
    device.channel = await device.addScanner();
    device.addStrapScan = async () => {
      const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), kill() {} });
      const ble = new BLEManager(broadcast(control), { ...control, spawn: () => child, watchdog: false });
      ble.configureBleUsers([{ user: 'olive', address: STRAP }]);
      await ble.startHRScan();
      device.ble = message => child.stdout.emit('data', Buffer.from(JSON.stringify({ address: STRAP, ...message }) + '\n'));
      device.ble({ status: 'found', name: 'fixture' });
      device.ble({ status: 'listening' });
    };
    return device;
  }
  const first = await collector('first');
  await first.addStrapScan();
  const second = await collector('second');

  let counter = 0;
  const feed = () => {
    counter += 1;
    for (const { channel } of [first, second]) channel.emit('data', 'HR', 101, { ComputedHeartRate: 151, BeatCount: counter });
    second.channel.emit('data', 'CAD', 102, { CalculatedCadence: 93, CumulativeCadenceRevolutionCount: counter });
  };
  const beat = (bpm, at = now()) => first.ble({ type: 'hr_data', timestamp: new Date(at).toISOString(), data: [0, bpm] });

  const accounts = { admin: { authenticated: true, admin: true }, member: { authenticated: true, admin: false } };
  const http = createRecordingHttp({ runtime, instanceId: 'studio', screenId: 'garage-screen', authorizeOperator: req => accounts[req.get('x-user')] ?? null });
  const otherHttp = createRecordingHttp({ runtime, instanceId: 'studio', screenId: 'living-room-screen', authorizeOperator: () => null });
  const mount = (...routers) => { const app = express(); for (const [at, router] of routers) app.use(at, router); return supertest(app); };
  const operatorApp = mount(['/operator', http.operator]);
  const send = (route, body, user = 'admin') => operatorApp.post('/operator' + route).set('x-user', user).send(body);
  const controlApp = mount(['/', http.control]);
  const displayApp = mount(['/', http.display]);
  const otherDisplayApp = mount(['/', otherHttp.display]);
  const show = (method, body, app = displayApp) => app.post('/display/' + method).set('Host', 'screen.localhost').set('Origin', 'http://screen.localhost').send(body);

  const ref = { generation: 'generation-one', takeId: 'take-1' };
  const ledger = () => JSON.parse(readFileSync(path.join(root, 'reservations.json'), 'utf8'));
  const workspace = () => JSON.parse(readFileSync(path.join(root, 'workspace.json'), 'utf8'));
  /** A selection that is valid in every way, so a refusal means the equipment or workspace is held. */
  async function select(changes = {}) {
    const { body: { confirmation } } = await send('/presentation', { ...ref, programId: 'bike-ride', takeId: changes.takeId ?? ref.takeId });
    return { action: 'reserve-recording', ...ref, participantId, roomId: 'garage', programId: 'bike-ride',
      controllerId: 'controller-1', screenId: 'garage-screen', sourceIds: ['strap', 'bike'], receiverIds: receivers,
      presentationConfirmation: { ...confirmation, affirmed: true }, ...changes };
  }
  async function arm() {
    expect((await send('/takes', await select())).status).toBe(201);
    const acquired = await send('/acquire', ref);
    expect(acquired).toMatchObject({ status: 200, body: { state: 'armed', blockedSources: [] } });
    expect([...acquired.body.stoppedReceivers].sort()).toEqual([...receivers].sort());
  }
  async function bind() {
    const { status, body } = await send('/display/bind', { ...ref, screenId: 'garage-screen', controllerId: 'controller-1' });
    expect(status).toBe(200);
    return body;
  }
  async function start() {
    await arm();
    const { displayToken, controllerToken } = await bind();
    const { status, body: session } = await show('attach', { token: displayToken });
    expect(status).toBe(200);
    const display = { sessionToken: session.sessionToken, ...ref };
    expect(await send('/start', ref)).toMatchObject({ status: 200, body: { state: 'recording' } });
    let sequence = 0;
    const control = (action, changes = {}, token = controllerToken) => controlApp.post('/control').set('Authorization', `Bearer ${token}`)
      .send({ ...ref, instanceId: 'studio', screenId: 'garage-screen', controllerId: 'controller-1', action, sequence: sequence += 1, ...changes });
    return { read: () => show('read', display), detach: () => show('detach', display), control, display };
  }
  function strapProof(changes = {}) {
    const [grant] = ledger().grants;
    const source = grant.sources.find(({ kind }) => kind === 'heart-rate');
    const stop = grant.acquisition.stops.find(({ id }) => id === 'ble-receiver');
    const { event, ...proof } = changes;
    return { instanceId: 'studio', participantId, grantId: grant.acquisition.grantId, endpoint: stop.endpoint,
      receiverId: stop.id, registrationId: stop.registrationId, ...proof,
      event: { ...ref, alias: source.alias, kind: 'heart-rate', measuredAt: now(), values: { bpm: 144 }, ...event } };
  }
  return { base, root, recording, runtime, saveWorkout, client, equipment, topology, programs, publish, first, second, collector, feed, beat, homeFrames, health,
    send, select, arm, bind, start, show, otherDisplayApp, displayApp, ref, ledger, workspace, strapProof, now, listener,
    advance: ms => { offset += ms; } };
}

const room = (equipment, changes) => ({ ...equipment, rooms: [{ ...equipment.rooms[0], ...changes }] });
const refused = { status: 404, body: { code: 'recording_unavailable' } };

describe('reserving a take', () => {
  it('needs the admin permission, a reviewed program and an explicit action', async () => {
    const { send, select, ledger, workspace, ref, publish, programs } = await station();
    const selection = await select();
    for (const user of ['nobody', 'member']) expect(await send('/takes', selection, user)).toMatchObject(refused);
    const { reportDigest } = selection.presentationConfirmation;
    for (const change of [
      { action: undefined }, { generation: 'earlier' }, { participantId: 'olive' }, { screenConfirmed: true },
      { presentationConfirmation: undefined }, { presentationConfirmation: { reportDigest, affirmed: false } },
      { takeId: 'take-9' }, { programId: 'draft-ride' }, { receiverIds: ['receiver-1', 'ble-receiver'] },
    ]) expect(await send('/takes', { ...selection, ...change })).toMatchObject(refused);
    expect((await send('/presentation', { ...ref, programId: 'draft-ride' })).body).toEqual({ ready: false });
    await publish({ programs: { version: 1, programs: [{ ...programs.programs[0], title: 'Edited after review' }] } });
    expect(await send('/takes', selection)).toMatchObject(refused);
    expect(ledger().grants).toEqual([]);
    expect(workspace().takeId).toBeNull();
  });

  it('refuses unhealthy, busy, unconfirmed or ambiguous equipment', async () => {
    const { send, select, ledger, publish, equipment } = await station();
    const selection = await select();
    const [garage] = equipment.rooms;
    for (const changed of [
      room(equipment, { healthy: false }),
      room(equipment, { activeHomeWorkoutIds: ['receiver-2'] }),
      room(equipment, { screen: { ...garage.screen, generation: 'earlier' } }),
      room(equipment, { sources: [garage.sources[0], ...garage.sources] }),
      { ...equipment, rooms: [garage, { id: 'other', sources: [garage.sources[0]], activeHomeWorkoutIds: [] }] },
      { ...equipment, rooms: [garage, { id: 'other', sources: [], activeHomeWorkoutIds: ['receiver-2'] }] },
      { ...equipment, rooms: [garage, { id: 'other', sources: [], activeHomeWorkoutIds: [], controller: garage.controller }] },
    ]) {
      await publish({ equipment: changed });
      expect(await send('/takes', selection)).toMatchObject(refused);
    }
    expect(ledger().grants).toEqual([]);
  });

  it('refuses a receiver that cannot return fresh input and leaves home running', async () => {
    const { send, select, ledger, workspace, feed, homeFrames } = await station({ stockScanner: true });
    expect(await send('/takes', await select())).toMatchObject({
      status: 409, body: { code: 'recording_handback_input_unavailable', receivers: ['receiver-1', 'receiver-2'] },
    });
    expect(ledger().grants).toEqual([]);
    expect(workspace().takeId).toBeNull();
    feed();
    expect(homeFrames).toHaveLength(3);
  });

  it('films the configured person and nobody else', async () => {
    const { send, select, start, feed, runtime, ref, ledger, recording } = await station({ participantId: 'olive' });
    expect(await send('/takes', { ...await select(), participantId: 'popeye' })).toMatchObject(refused);
    expect(ledger().grants).toEqual([]);
    const { read } = await start();
    expect(ledger().grants[0]).toMatchObject({ participantId: 'olive', state: 'recording' });
    feed();
    feed();
    await vi.waitFor(async () => expect((await read()).body.metrics).toEqual({ bpm: 151, rpm: 93 }));
    const identity = { ...ref, instanceId: 'studio' };
    expect(runtime.isRecordingDisplayAttached({ ...identity, participantId: 'olive' })).toBe(true);
    expect(runtime.isRecordingDisplayAttached({ ...identity, participantId: 'popeye' })).toBe(false);
    for (const participantId of [undefined, '', 'Not An Id']) {
      expect(() => createRecordingRuntime({ recording: { ...recording, participantId } })).toThrow('Recording participant required');
    }
  });

  it('accepts simulated equipment only', () => {
    for (const recording of [undefined, { mode: 'physical', root: '/tmp' }, { mode: 'synthetic', root: 'relative' }]) {
      expect(() => createRecordingRuntime({ recording })).toThrow('Synthetic recording runtime required');
    }
  });

  it('leaves home alone until acquisition: provisioning, normal use and a reset create no grant', async () => {
    const { send, ledger, feed, beat, homeFrames } = await station();
    feed();
    beat(120);
    expect(homeFrames).toHaveLength(4);
    expect(homeFrames.every(frame => !Object.hasOwn(frame, 'homeSessionId'))).toBe(true);
    expect((await send('/generation', {})).body.generation).not.toBe('generation-one');
    expect(ledger().grants).toEqual([]);
  });
});

describe('acquiring sensors', () => {
  it.each([
    ['one receiver stops answering', async s => { s.hooks.onStop = () => s.second.control.close(); }],
    ['a second scanner nobody declared', s => s.second.addScanner(1)],
    ['a declared receiver is offline', s => s.second.control.close()],
    ['a home workout began', s => s.publish({ equipment: room(s.equipment, { activeHomeWorkoutIds: ['receiver-2'] }) })],
  ])('blocks every selected route when %s', async (_name, spoil) => {
    const hooks = {};
    const s = await station({ portHooks: hooks });
    expect((await s.send('/takes', await s.select())).status).toBe(201);
    s.feed();
    const before = s.homeFrames.length;
    const extra = await spoil({ ...s, hooks });
    const response = await s.send('/acquire', s.ref);
    expect(response.status).not.toBe(200);
    s.feed();
    s.beat(130);
    extra?.emit?.('data', 'CAD', 102, { CalculatedCadence: 96 });
    const [grant] = s.ledger().grants;
    if (grant.acquisition) {
      expect(grant).toMatchObject({ state: 'interrupted', acquisition: { status: 'blocked' } });
      expect(s.homeFrames).toHaveLength(before);
    } else {
      // Refused before anything was fenced: home never lost a reading.
      expect(response.body.code).toBe('recording_handback_input_unavailable');
      expect(s.homeFrames.length).toBeGreaterThan(before);
    }
    expect((await s.send('/start', s.ref)).status).toBe(404);
  });
});

describe('the display', () => {
  it('belongs to one screen and one controller with playback actions only', async () => {
    const { arm, bind, show, send, ref, otherDisplayApp, displayApp, runtime } = await station();
    await displayApp.get('/').expect(200).expect('permissions-policy', /camera=\(\), microphone=\(\)/);
    await arm();
    for (const change of [{ screenId: 'living-room-screen' }, { controllerId: 'other-controller' }]) {
      expect((await send('/display/bind', { ...ref, screenId: 'garage-screen', controllerId: 'controller-1', ...change })).status).toBe(404);
    }
    const displaced = await bind();
    const { displayToken, controllerToken } = await bind();
    expect((await show('attach', { token: displaced.displayToken })).status).toBe(404);
    expect((await show('attach', { token: displayToken }, otherDisplayApp)).status).toBe(404);
    expect((await displayApp.post('/display/attach').set('Origin', 'http://elsewhere.localhost').send({ token: displayToken })).status).toBe(404);
    expect((await send('/start', ref)).status).toBe(404);
    const { body: session } = await show('attach', { token: displayToken });
    expect((await show('attach', { token: displayToken })).status).toBe(404);
    const armed = await show('read', { sessionToken: session.sessionToken, ...ref });
    expect(armed.body).toEqual({ generation: ref.generation, validForMs: expect.any(Number) });
    expect(controllerToken).not.toBe(displayToken);
    expect(runtime.isRecordingDisplayAttached({ ...ref, instanceId: 'studio', participantId: 'popeye' })).toBe(false);
  });

  it('refuses administrative actions, other targets and replayed commands', async () => {
    const { start } = await station();
    const { control, read } = await start();
    for (const action of ['admin', 'pair', 'automation', 'camera', 'microphone', 'fingerprint', 'cast', 'midi', 'game']) {
      expect((await control(action)).status).toBe(404);
    }
    for (const change of [{ controllerId: 'other-controller' }, { screenId: 'living-room-screen' }, { generation: 'earlier' }]) {
      expect((await control('play', change)).status).toBe(404);
    }
    expect((await control('play', {}, 'f'.repeat(64))).status).toBe(404);
    expect((await control('play', { sequence: 50 })).status).toBe(200);
    expect((await control('pause', { sequence: 50 })).status).toBe(404);
    expect((await read()).body).toMatchObject({ playback: 'playing', program: { title: 'Synthetic cadence practice' } });
  });

  it('shows readings on the page and clears them when the take ends', async () => {
    const { arm, bind, send, show, ref, beat, feed, ledger } = await station();
    await arm();
    const { displayToken } = await bind();
    const { recordingDisplayPage, recordingDisplayScript } = await import('../browser/recording-display.mjs');
    const dom = new JSDOM(recordingDisplayPage.replace(/<(script|link)[^>]*>(<\/script>)?/g, ''), { url: 'http://screen.localhost/', runScripts: 'outside-only' });
    cleanups.push(() => dom.window.close());
    dom.window.fetch = async (url, { body }) => {
      const response = await show(url.split('/').at(-1), JSON.parse(body));
      return { ok: response.status === 200, json: async () => response.body };
    };
    dom.window.eval(recordingDisplayScript);
    const el = id => dom.window.document.getElementById(id);
    expect(displayToken).toMatch(/^[0-9A-HJKMNP-TV-Z]{8}$/);
    // As a person types it: small letters, a space, and letters that look like digits.
    el('access-code').value = `${displayToken.slice(0, 4)} ${displayToken.slice(4)}`.toLowerCase().replace(/0/g, 'o').replace(/1/g, 'l');
    el('connect').dispatchEvent(new dom.window.Event('submit', { cancelable: true }));
    await vi.waitFor(() => expect(el('connect').hidden).toBe(true));
    expect(el('ride').hidden).toBe(true);
    expect((await send('/start', ref)).status).toBe(200);
    feed();
    feed();
    beat(163);
    await vi.waitFor(() => {
      expect(el('ride').hidden).toBe(false);
      expect(el('heart-rate').textContent).toBe('163');
      expect(el('cadence').textContent).toBe('93');
    }, { timeout: 4_000 });
    expect((await send('/end', { ...ref, grantId: ledger().grants[0].id, reason: 'operator-ended' })).status).toBe(200);
    await vi.waitFor(() => expect(el('ride').hidden).toBe(true), { timeout: 4_000 });
    expect([el('ride-title').textContent, el('heart-rate').textContent, el('cadence').textContent]).toEqual(['', '', '']);
    expect([dom.window.localStorage.length, dom.window.sessionStorage.length]).toEqual([0, 0]);
  });
});

describe('live readings', () => {
  it('reach the take only, once each, while an unrelated sensor stays on home', async () => {
    const { start, feed, beat, homeFrames, health, ledger, workspace, strapProof, root, first, now } = await station();
    const { read, control } = await start();
    await control('play');
    const [homeBefore, receivedBefore] = [homeFrames.length, health.snapshot().receivedCount];
    const saved = JSON.stringify([ledger(), workspace()]);
    expect((await read()).body.metrics).toEqual({ bpm: null, rpm: null });
    beat(167, now() - 60_000);
    feed();
    feed();
    await vi.waitFor(async () => expect((await read()).body.metrics).toEqual({ bpm: 151, rpm: 93 }));
    beat(158);
    await vi.waitFor(async () => expect((await read()).body.metrics.bpm).toBe(158));
    expect(homeFrames).toHaveLength(homeBefore);
    expect(health.snapshot().receivedCount).toBe(receivedBefore);

    await new Promise(resolve => setTimeout(resolve, 60));
    for (const change of [
      { instanceId: 'elsewhere' }, { participantId: 'olive' }, { grantId: 'old-grant' }, { registrationId: 'old-registration' },
      { event: { generation: 'earlier' } }, { event: { takeId: 'other-take' } }, { event: { measuredAt: now() - 5_000 } },
      { event: { alias: 'sensor-unknown' } }, { event: { sourceId: 'strap' } },
    ]) expect(await postSample(root, strapProof(change)), JSON.stringify(change)).toBe(404);
    const proof = strapProof();
    expect(await postSample(root, proof)).toBe(204);
    expect(await postSample(root, proof)).toBe(404);
    expect(JSON.stringify([ledger(), workspace()])).toBe(saved);
    expect(saved).not.toMatch(/bpm|rpm|"values"/);

    first.channel.emit('data', 'CAD', 103, { CalculatedCadence: 87 });
    expect(homeFrames).toHaveLength(homeBefore + 1);
    expect(homeFrames.at(-1).deviceId).toBe(103);
  });
});

describe('interruption', () => {
  it.each([
    ['a source leaves the room', s => s.publish({ equipment: room(s.equipment, { sources: [s.equipment.rooms[0].sources[0]] }) })],
    ['a receiver goes offline', s => s.second.control.close()],
    ['a receiver registers again', async s => { await s.second.control.close(); await s.collector('second'); }],
    ['the controller restarts', s => s.publish({ equipment: room(s.equipment, { controller: { ...s.equipment.rooms[0].controller, bootId: 'boot-two' } }) })],
    ['the strap disconnects', s => s.first.ble({ status: 'disconnected' })],
    ['the receiver mapping is published again', s => s.publish({ topology: { ...s.topology, sources: { ...s.topology.sources, spare: [{ transport: 'ant', deviceId: 104 }] } } })],
    ['the screen closes', (_s, take) => take.detach()],
    ['the screen stops answering', s => s.advance(4_001)],
    ['the lease runs out', s => s.advance(121_000)],
  ])('clears the screen and keeps the sensors blocked when %s', async (_name, lose) => {
    const s = await station();
    const take = await s.start();
    s.feed();
    s.feed();
    await vi.waitFor(async () => expect((await take.read()).body.metrics.rpm).toBe(93));
    const before = s.homeFrames.length;
    const proof = s.strapProof();
    await lose(s, take);
    expect((await take.control('pause')).status).toBe(404);
    expect(await take.read()).toMatchObject(refused);
    await vi.waitFor(() => expect(s.ledger().grants[0]).toMatchObject({ state: 'interrupted', acquisition: { status: 'blocked' } }));
    expect(await postSample(s.root, proof)).toBe(404);
    s.feed();
    s.beat(140);
    expect(s.homeFrames).toHaveLength(before);
    expect(s.workspace().takeId).toBe('take-1');
    for (const [route, body] of [['/renew', s.ref], ['/start', s.ref], ['/generation', {}], ['/takes', await s.select({ takeId: 'take-2' })]]) {
      expect(await s.send(route, body)).toMatchObject(refused);
    }
    expect(s.runtime.isRecordingDisplayAttached({ ...s.ref, instanceId: 'studio', participantId: 'popeye' })).toBe(false);
    expect(JSON.stringify(s.ledger())).not.toMatch(/bpm|rpm/);
    // Ending it afterwards does not turn it into a workout.
    expect((await s.send('/end', { ...s.ref, grantId: s.ledger().grants[0].id, reason: 'operator-ended' })).body.sessionStatus).toBe('interrupted');
    expect(s.saveWorkout).not.toHaveBeenCalled();
  });
});

describe('returning to home', () => {
  it.each(['ended', 'interrupted'])('needs an operator and a clean boundary from every receiver after an %s take', async state => {
    const s = await station();
    const take = await s.start();
    s.feed();
    const [grant] = s.ledger().grants;
    const back = { grantId: grant.id, generation: s.ref.generation, receivers, operatorConfirmed: true };
    expect((await s.send('/handback', back)).body.restored).toBe(false);
    if (state === 'interrupted') await take.detach();
    else expect((await s.send('/end', { ...s.ref, grantId: grant.id, reason: 'operator-ended' })).body).toMatchObject({ blocked: true, sessionStatus: 'ended' });
    const before = s.homeFrames.length;
    const heldBack = s.now();
    s.advance(5);
    s.feed();
    s.beat(199, heldBack);
    expect(s.homeFrames).toHaveLength(before);
    expect((await s.send('/handback', { ...back, operatorConfirmed: false })).body.restored).toBe(false);
    expect((await s.send('/handback', { ...back, receivers: receivers.slice(1) })).body.restored).toBe(false);
    expect((await s.send('/handback', back, 'member')).status).toBe(404);

    s.second.channel.unavailable = true;
    const pending = await s.send('/handback', back);
    expect(pending.body).toMatchObject({ restored: false, acquisitionUnavailableReceivers: ['receiver-2'] });
    s.feed();
    expect(s.homeFrames).toHaveLength(before);
    expect(await s.send('/takes', await s.select({ takeId: 'take-2' }))).toMatchObject(refused);

    s.second.channel.unavailable = false;
    const returned = await s.send('/handback', back);
    expect(returned.body).toMatchObject({ restored: true, homeSessionFresh: true, homeSessionId: expect.any(String) });
    expect([...returned.body.quietReceivers].sort()).toEqual([...receivers].sort());
    expect((await s.send('/handback', back)).body).toEqual(returned.body);
    expect(s.ledger().grants).toEqual([]);

    // Old scanner callbacks and old capture times never count as fresh input.
    s.feed();
    s.beat(199, heldBack);
    expect(s.homeFrames).toHaveLength(before);
    s.advance(5);
    s.beat(133);
    s.second.channel.fresh.get(102)('CAD', { CalculatedCadence: 85, CumulativeCadenceRevolutionCount: 1 });
    expect(s.homeFrames.slice(before).map(frame => [frame.deviceId, frame.homeSessionId])).toEqual([
      ['ble_olive', returned.body.homeSessionId], [102, returned.body.homeSessionId],
    ]);
    expect((await s.send('/takes', await s.select({ takeId: 'take-2' }))).status).toBe(201);
  });

  it('asks for verification when storage cannot confirm the return', async () => {
    const s = await station();
    await s.start();
    const [grant] = s.ledger().grants;
    await s.send('/end', { ...s.ref, grantId: grant.id, reason: 'operator-ended' });
    const back = { grantId: grant.id, generation: s.ref.generation, receivers, operatorConfirmed: true };
    const inode = fs.statSync(s.root).ino;
    const realSync = fs.fsyncSync;
    const sync = vi.spyOn(fs, 'fsyncSync').mockImplementation(descriptor => {
      if (fs.fstatSync(descriptor).ino === inode) throw new Error('Fixture directory sync failed');
      return realSync(descriptor);
    });
    let uncertain;
    try {
      uncertain = await s.send('/handback', back);
      expect(uncertain.body.verificationRequired).toBe(true);
      expect(await s.send('/takes', await s.select({ takeId: 'take-2' }))).toMatchObject(refused);
    } finally { sync.mockRestore(); }
    const verified = await s.send('/handback', back);
    expect(verified.body).toMatchObject({ restored: true, homeSessionId: uncertain.body.homeSessionId });
    expect(verified.body.verificationRequired).toBeUndefined();
    expect(s.workspace()).toMatchObject({ takeId: null });
    expect(s.workspace().pendingHandback).toBeUndefined();
  });

  it('refuses a second runtime on the same directory and reclaims nothing that is live', async () => {
    const { recording, runtime, root, listener } = await station();
    await expect(listenRecordingRuntime({ recording, runtime, instanceId: 'studio' })).rejects.toMatchObject({ code: 'FILE_LOCK_HELD' });
    expect(existsSync(path.join(root, 'samples.sock'))).toBe(true);
    await listener.close();
    expect(existsSync(path.join(root, 'samples.sock'))).toBe(false);
  });
});
