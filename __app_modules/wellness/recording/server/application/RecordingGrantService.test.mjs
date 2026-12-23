import { EventEmitter, once } from 'node:events';
import { execFileSync } from 'node:child_process';
import { chmodSync, cpSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BLEManager } from '../../../fitness/services/fitness-controller/src/ble.mjs';
import { createDataPathHealth, createFitnessDataBroadcaster } from '../../../fitness/services/fitness-controller/src/dataPathHealth.mjs';
import { createFitnessReceiverControl, createReceiverAcquisitionClient } from '../../../fitness/services/fitness-controller/src/receiverControl.mjs';
import { publishRecordingReceiverTopology, sanitizeSensorEvent } from '../composition.mjs';
import { createRecordingRuntime } from '../composition-runtime.mjs';
import { createRecordingGrantService } from './RecordingGrantService.mjs';
import { createRecordingGrantStore } from './RecordingGrantStore.mjs';
import { createRecordingGrantFile, provisionRecordingGrantFile } from '../adapters/RecordingGrantFile.mjs';
import { createRecordingWorkspaceFile, provisionRecordingWorkspaceFile } from '../adapters/RecordingWorkspaceFile.mjs';
import { createRecordingWorkspace } from './RecordingWorkspace.mjs';

const temporary = [];
const makeDir = (root, name) => {
  const directory = path.join(root, name);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  return directory;
};

afterEach(() => {
  for (const root of temporary.splice(0)) {
    for (const file of readdirSync(root, { recursive: true })) {
      const entry = path.join(root, file);
      if (lstatSync(entry).isDirectory()) chmodSync(entry, 0o700);
    }
    rmSync(root, { recursive: true, force: true });
  }
});

const operator = Object.freeze({ authenticated: true, admin: true });

async function station(root, instanceId, afterFence) {
  const directory = makeDir(root, instanceId);
  provisionRecordingWorkspaceFile(directory, { instanceId, generation: 'initial' });
  const storage = createRecordingWorkspaceFile(directory);
  let next = 0;
  const hooked = {
    ...storage,
    exclusive(operation) {
      return storage.exclusive(guard => operation(Object.freeze({
        ...guard,
        commit(state) {
          guard.commit(state);
          afterFence?.(state);
        },
      })));
    },
  };
  const controller = createRecordingWorkspace({ storage: hooked, newId: () => `${instanceId}-generation-${next += 1}` });
  await controller.advanceGeneration(controller.openScope(operator));
  return { scope: controller.openScope(operator), workspace: storage, hooked, controller };
}

/** One service instance serves both stations by routing each scope to its workspace. */
function workspaceFor(...stations) {
  const owner = scope => stations.find(entry => entry.scope === scope)?.controller ?? stations[0].controller;
  return Object.fromEntries(['assertAuthorizedScope', 'withGeneration', 'prepareTake', 'withTakeHandback'].map(name =>
    [name, (scope, ...args) => owner(scope)[name](scope, ...args)]));
}

const selection = Object.freeze({
  action: 'reserve-recording', takeId: 'take-1', roomId: 'garage', programId: 'fitness-content', participantId: 'popeye',
  controllerId: 'controller-1', screenId: 'garage-demo', sourceIds: ['sensor-1'], receiverIds: ['receiver-1'],
});
const alternate = Object.freeze({
  takeId: 'take-2', roomId: 'side-room', controllerId: 'controller-2', screenId: 'side-demo',
  sourceIds: ['sensor-2'], receiverIds: ['receiver-2'],
});

async function fixture({ target = {}, beforeCommitRead, afterCommit, afterFence, verifyAcquisition, verifyDisplay, display, configureReceiverPort, leaseMs = 100, provision = true } = {}) {
  const prefix = configureReceiverPort ? '/tmp/rr-' : path.join(os.tmpdir(), 'recording-grant-');
  const root = realpathSync(mkdtempSync(prefix));
  temporary.push(root);
  const storeRoot = makeDir(root, 'recording-control');
  if (provision) provisionRecordingGrantFile(storeRoot);
  const store = createRecordingGrantStore(createRecordingGrantFile(storeRoot));
  let clock = 1000;
  const observe = selected => ({
    healthy: true, screenConfirmed: true, programApproved: true, participantId: 'popeye',
    homeWorkoutActive: false,
    routes: selected.sourceIds.map(sourceId => ({ sourceId, receiverIds: selected.receiverIds })),
    ...target,
  });
  const options = {
    async withSelectionReadiness(_scope, selected, commit) {
      await beforeCommitRead?.();
      const grant = await commit(() => observe(selected));
      afterCommit?.();
      return grant;
    },
    verifyAcquisition, verifyDisplay, display, receiverPort: await configureReceiverPort?.(storeRoot, () => clock),
    now: () => clock, leaseMs,
  };
  const station1 = await station(root, 'demo-one', state => { if (state.takeId) afterFence?.(); });
  const station2 = await station(root, 'demo-two');
  options.workspace = workspaceFor(station1, station2);
  const service = createRecordingGrantService({ store, ...options });
  const input = { ...selection, scope: station1.scope, generation: station1.scope.generation };
  const next = { ...input, ...alternate, scope: station2.scope, generation: station2.scope.generation };
  return { input, next, service, station1, station2, storeRoot, now: () => clock, advance: ms => { clock += ms; },
    reopenStore: () => createRecordingGrantStore(createRecordingGrantFile(storeRoot)),
    anotherService: () => createRecordingGrantService({ store: createRecordingGrantStore(createRecordingGrantFile(storeRoot)), ...options }) };
}

describe('recording grants', () => {
  it('rejects a second grant for an already reserved source', async () => {
    const { service, input, reopenStore } = await fixture();
    const grant = await service.reserveRecording(input);
    await expect(service.reserveRecording({ ...input, takeId: 'take-2' })).rejects.toMatchObject({ code: 'SOURCE_RESERVED' });
    expect(reopenStore().list()).toEqual([grant]);
  });

  it('admits one competing source reservation across independent service instances', async () => {
    const { service, anotherService, input, next, reopenStore } = await fixture();
    const results = await Promise.allSettled([
      service.reserveRecording(input),
      anotherService().reserveRecording({ ...next, sourceIds: input.sourceIds }),
    ]);
    const grants = results.filter(result => result.status === 'fulfilled');
    const denials = results.filter(result => result.status === 'rejected');
    expect(grants).toHaveLength(1);
    expect(denials.map(result => result.reason.code)).toEqual(['SOURCE_RESERVED']);
    expect(reopenStore().list()).toEqual([grants[0].value]);
  });

  it('stops presenting a take as soon as its recording grant ends, even before handback', async () => {
    const { input, service, station1, reopenStore, now } = await fixture();
    const grant = await service.reserveRecording(input);
    const state = station1.workspace.read();
    const read = () => service.readActivePresentation(input.scope, state);
    expect(read().id).toBe(grant.id);
    const { instanceId, generation, takeId } = grant;
    await reopenStore().update({ instanceId, generation, takeId }, (_current, persist) => persist({
      state: 'ended', end: { reason: 'operator-ended', at: now() },
      acquisition: { grantId: grant.id, topologyDigest: null, sourceKeys: null, status: 'blocked' },
    }));
    expect(read).toThrow();
    expect(station1.workspace.read()).toMatchObject({ takeId, takeGrantId: grant.id });
  });

  it('rejects a presentation for the wrong grant even when the take name matches', async () => {
    const { input, service, station1 } = await fixture();
    await service.reserveRecording(input);
    const state = station1.workspace.read();
    for (const takeGrantId of [undefined, 'other-grant']) {
      expect(() => service.readActivePresentation(input.scope, { ...state, takeGrantId })).toThrow();
    }
  });

  it('requires one-time explicit provisioning before mutating a new root', async () => {
    const { service, input, station1, storeRoot } = await fixture({ provision: false });
    await expect(service.reserveRecording(input)).rejects.toMatchObject({ code: 'RECORDING_LEDGER_UNAVAILABLE' });
    expect(readdirSync(storeRoot)).toEqual([]);
    expect(station1.workspace.read().takeId).toBeNull();
    provisionRecordingGrantFile(storeRoot);
    expect(JSON.parse(readFileSync(path.join(storeRoot, 'reservations.json'), 'utf8'))).toEqual({ version: 1, grants: [] });
    expect(() => provisionRecordingGrantFile(storeRoot)).toThrow();
    await expect(service.reserveRecording(input)).resolves.toMatchObject({ state: 'preparing' });
  });

  it('refuses a reopened ledger that disappeared while an earlier workspace retains its take', async () => {
    const { service, anotherService, input, next, station1, station2, storeRoot } = await fixture();
    await service.reserveRecording(input);
    const ledger = path.join(storeRoot, 'reservations.json');
    rmSync(ledger);
    await expect(anotherService().reserveRecording({
      ...next, sourceIds: input.sourceIds, receiverIds: input.receiverIds,
    })).rejects.toMatchObject({ code: 'RECORDING_LEDGER_UNAVAILABLE' });
    expect(() => provisionRecordingGrantFile(storeRoot)).toThrow();
    expect(() => lstatSync(ledger)).toThrow();
    expect(station1.workspace.read().takeId).toBe('take-1');
    expect(station2.workspace.read().takeId).toBeNull();
  });

  it('refuses a workout that becomes active while waiting on final readiness', async () => {
    const target = {};
    const { service, input, station1, reopenStore } = await fixture({
      target,
      async beforeCommitRead() {
        await Promise.resolve();
        target.homeWorkoutActive = true;
      },
    });
    await expect(service.reserveRecording(input)).rejects.toMatchObject({ code: 'HOME_WORKOUT_ACTIVE' });
    expect(reopenStore().list()).toEqual([]);
    expect(station1.workspace.read().takeId).toBeNull();
  });

  it.each(['reservations.json', 'reservations.lock'])('refuses replacement of %s at the fence write', async file => {
    let targetFile;
    const { service, input, station1, storeRoot } = await fixture({
      afterFence() {
        execFileSync(process.execPath, ['-e', `
          const fs = require('node:fs');
          const file = process.argv[1];
          fs.renameSync(file, file + '.prior');
          if (file.endsWith('.lock')) fs.writeFileSync(file, '', { mode: 0o600 });
        `, targetFile]);
      },
    });
    targetFile = path.join(storeRoot, file);
    await expect(service.reserveRecording(input)).rejects.toMatchObject({ code: 'RECORDING_LEDGER_UNAVAILABLE' });
    expect(station1.workspace.read().takeId).toBe('take-1');
    expect(readFileSync(targetFile + '.prior', 'utf8')).toBe(file.endsWith('.lock') ? '' : '{"version":1,"grants":[]}');
    if (file.endsWith('.lock')) {
      expect(readFileSync(path.join(storeRoot, 'reservations.json'), 'utf8')).toBe('{"version":1,"grants":[]}');
    } else {
      expect(() => lstatSync(targetFile)).toThrow();
    }
  });

  it('refuses a synthetic inventory changed by another process at the fence write', async () => {
    let equipmentFile, updatedInventory;
    const { input, station1, storeRoot, reopenStore } = await fixture({
      afterFence() {
        execFileSync(process.execPath, ['-e', `
          const fs = require('node:fs');
          const [target, bytes] = process.argv.slice(1);
          fs.writeFileSync(target + '.next', bytes, { mode: 0o600 });
          fs.renameSync(target + '.next', target);
        `, equipmentFile, updatedInventory]);
      },
    });
    const { scope, ...selection } = input;
    const room = {
      id: selection.roomId, healthy: true, controller: { id: selection.controllerId, paired: true },
      screen: { id: selection.screenId, confirmed: true, instanceId: scope.instanceId, generation: scope.generation },
      sources: [{ id: 'sensor-1', kind: 'heart-rate', receiverIds: ['receiver-1'] }],
      receiverIds: ['receiver-1'], activeHomeWorkoutIds: [],
    };
    equipmentFile = path.join(storeRoot, 'equipment.json');
    writeFileSync(equipmentFile, JSON.stringify({ version: 1, mode: 'synthetic', rooms: [room] }), { mode: 0o600 });
    updatedInventory = JSON.stringify({ version: 1, mode: 'synthetic', rooms: [{ ...room, activeHomeWorkoutIds: ['receiver-1'] }] });
    writeFileSync(path.join(storeRoot, 'programs.json'), JSON.stringify({ version: 1, programs: [
      { id: selection.programId, title: 'Fixture program', durationSeconds: 60, approved: true },
    ] }), { mode: 0o600 });
    const runtime = createRecordingRuntime({
      recording: { mode: 'synthetic', root: storeRoot, participantId: 'popeye' }, workspaceStorage: station1.hooked,
      receiverPort: {
        withDeadline: (_timeout, operation) => operation(new AbortController().signal),
        enumerateReceivers: async () => [{ id: 'receiver-1', registrationId: 'registration-1', returnCapable: true }],
      },
    });
    const runtimeScope = runtime.openOperatorScope(operator);
    const { confirmation } = runtime.reviewPresentation(runtimeScope, selection);
    await expect(runtime.beginTake(runtimeScope, {
      ...selection, presentationConfirmation: { ...confirmation, affirmed: true },
    })).rejects.toMatchObject({ code: 'RECORDING_READINESS_CHANGED' });
    expect(readFileSync(equipmentFile, 'utf8')).toBe(updatedInventory);
    expect(station1.workspace.read().takeId).toBe('take-1');
    expect(reopenStore().list()).toEqual([]);
  });

  it('acknowledges the durable reservation when a guard fails during cleanup', async () => {
    const { service, input, station1, reopenStore } = await fixture({
      afterCommit() { throw new Error('Guard cleanup failed'); },
    });
    const grant = await service.reserveRecording(input);
    expect(grant.state).toBe('preparing');
    expect(reopenStore().list()).toEqual([grant]);
    expect(station1.workspace.read().takeId).toBe('take-1');
  });

  it('rejects an overlapping receiver with distinct sources', async () => {
    const { service, input, next, station2, reopenStore } = await fixture();
    const first = await service.reserveRecording(input);
    await expect(service.reserveRecording({ ...next, receiverIds: input.receiverIds })).rejects.toMatchObject({ code: 'RECEIVER_RESERVED' });
    expect(station2.workspace.read().takeId).toBeNull();
    expect(reopenStore().list()).toEqual([first]);
  });

  it('admits distinct selections in different isolated demo workspaces', async () => {
    const { service, input, next, station1, station2, reopenStore } = await fixture();
    const first = await service.reserveRecording(input);
    const second = await service.reserveRecording(next);
    expect(first).toMatchObject({
      takeId: 'take-1', roomId: 'garage', programId: 'fitness-content', participantId: 'popeye', instanceId: 'demo-one',
      generation: input.generation, screenId: 'garage-demo', controllerId: 'controller-1', state: 'preparing',
      sourceIds: ['sensor-1'], receiverIds: ['receiver-1'], expiresAt: 1100,
    });
    expect(second).toMatchObject({ takeId: 'take-2', instanceId: 'demo-two', generation: next.generation, state: 'preparing' });
    expect(station1.workspace.read().takeId).toBe('take-1');
    expect(station2.workspace.read().takeId).toBe('take-2');
    expect(reopenStore().list()).toEqual([first, second]);
  });

  it.each([
    ['missing operator action', { action: undefined }],
    ['structural imitation of an authorized scope', { scope: { instanceId: 'demo-one', generation: 'initial' } }],
    ['non-Popeye persona', { participantId: 'somebody-else' }],
    ['stale generation', { generation: 'initial' }],
  ])('refuses %s without claiming equipment', async (_label, amendment) => {
    const { service, input, station1, reopenStore } = await fixture();
    await expect(service.reserveRecording({ ...input, ...amendment })).rejects.toThrow();
    expect(station1.workspace.read().takeId).toBeNull();
    expect(reopenStore().list()).toEqual([]);
  });

  it.each([
    [{ healthy: false }, 'TARGET_UNHEALTHY'],
    [{ homeWorkoutActive: true }, 'HOME_WORKOUT_ACTIVE'],
    [{ screenConfirmed: false }, 'SCREEN_UNCONFIRMED'],
    [{ programApproved: false }, 'PROGRAM_UNAPPROVED'],
    [{ routes: [] }, 'INCOMPLETE_MAPPING'],
    [{ routes: [{ sourceId: 'sensor-1', receiverIds: ['receiver-1', 'unselected-receiver'] }] }, 'INCOMPLETE_MAPPING'],
  ])('refuses unready equipment or program with %j', async (target, code) => {
    const { service, input, station1, reopenStore } = await fixture({ target });
    await expect(service.reserveRecording(input)).rejects.toMatchObject({ code });
    expect(station1.workspace.read().takeId).toBeNull();
    expect(reopenStore().list()).toEqual([]);
  });

  it('holds expired equipment after reopening the store and refuses late renewal', async () => {
    const { service, anotherService, input, next, advance, reopenStore } = await fixture();
    await service.reserveRecording(input);
    advance(99);
    const renewed = await service.renewRecording(input.scope, { generation: input.generation, takeId: input.takeId });
    expect(renewed.expiresAt).toBe(1199);
    advance(100);
    await expect(anotherService().renewRecording(input.scope, { generation: input.generation, takeId: input.takeId }))
      .rejects.toMatchObject({ code: 'LEASE_EXPIRED' });
    await expect(anotherService().reserveRecording({ ...next, sourceIds: input.sourceIds })).rejects.toMatchObject({ code: 'SOURCE_RESERVED' });
    expect(reopenStore().list()).toEqual([{ ...renewed, state: 'interrupted', interruption: { reason: 'expired', at: 1199 } }]);
  });

  it('refuses binding before acquisition and keeps the reservation preparing', async () => {
    const { service, input, reopenStore } = await fixture({ display: { createToken: () => 'fixture' } });
    const grant = await service.reserveRecording(input);
    const { generation, takeId, screenId, controllerId } = grant;
    await expect(service.bindRecordingDisplay(input.scope, { generation, takeId, screenId, controllerId }))
      .rejects.toMatchObject({ code: 'DISPLAY_REQUEST_DENIED' });
    expect(reopenStore().list()).toEqual([grant]);
  });

  it.each(['profile mismatch', 'ambiguous coverage', 'uncovered physical binding'])('refuses exact ANT %s before claiming the workspace', async fault => {
    let collector;
    try {
      const { service, input, station1, reopenStore } = await fixture({
        target: { routes: [{ sourceId: 'sensor-1', kind: 'heart-rate', receiverIds: ['receiver-1'] }] },
        async configureReceiverPort(root) {
          const port = createReceiverAcquisitionClient(root);
          const aliases = { 'ant:device:101': 'receiver-1' };
          if (fault === 'ambiguous coverage') aliases['ant:0'] = 'extra-receiver';
          await publishRecordingReceiverTopology(root, Buffer.from(JSON.stringify({
            version: 1, collectors: { fixture: aliases },
            sources: { 'sensor-1': [
              { transport: 'ant', deviceId: 101 },
              ...(fault === 'uncovered physical binding' ? [{ transport: 'ant', deviceId: 102 }] : []),
            ] },
          })), port);
          collector = createFitnessReceiverControl({ root, collectorId: 'fixture' });
          await collector.listen();
          collector.registerReceiver({ transport: 'ant', key: 'ant:device:101',
            sensorKind: fault === 'profile mismatch' ? 'cadence' : 'heart-rate',
            acquireHomeInput: () => () => {}, canRenew: () => true });
          if (fault === 'ambiguous coverage') {
            collector.registerReceiver({ transport: 'ant', key: 'ant:0', acquireHomeInput: () => () => {} });
          }
          return port;
        },
      });
      await expect(service.reserveRecording(input)).rejects.toMatchObject({
        code: 'RECORDING_HANDBACK_INPUT_UNAVAILABLE', receivers: ['receiver-1'],
      });
      expect(station1.workspace.read().takeId).toBeNull();
      expect(reopenStore().list()).toEqual([]);
      expect(collector.allowsHome({ transport: 'ant', deviceId: 101 })).toBe(true);
    } finally {
      await collector?.close();
    }
  });

  it('refuses an uncovered physical binding introduced before exact ANT stops', async () => {
    let collector;
    const source = { transport: 'ant', deviceId: 101 };
    const topology = { version: 1, collectors: { fixture: { 'ant:device:101': 'receiver-1' } },
      sources: { 'sensor-1': [source] } };
    async function listen(root, now) {
      collector = createFitnessReceiverControl({ root, collectorId: 'fixture', now });
      await collector.listen();
      collector.registerReceiver({
        transport: 'ant', key: 'ant:device:101', sensorKind: 'heart-rate',
        acquireHomeInput: () => () => {}, canRenew: () => true,
      });
    }
    try {
      const { service, input, storeRoot, now, reopenStore } = await fixture({
        target: { routes: [{ sourceId: 'sensor-1', kind: 'heart-rate', receiverIds: ['receiver-1'] }] },
        async configureReceiverPort(root, clock) {
          const client = createReceiverAcquisitionClient(root);
          await publishRecordingReceiverTopology(root, Buffer.from(JSON.stringify(topology)), client);
          await listen(root, clock);
          return client;
        },
      });
      const reserved = await service.reserveRecording(input);
      const client = createReceiverAcquisitionClient(storeRoot);
      await collector.close();
      await publishRecordingReceiverTopology(storeRoot, Buffer.from(JSON.stringify({
        ...topology, sources: { 'sensor-1': [source, { transport: 'ant', deviceId: 102 }] },
      })), client);
      await listen(storeRoot, now);
      await expect(service.acquireRecordingSources(input.scope, { takeId: reserved.takeId, generation: reserved.generation }))
        .rejects.toMatchObject({ code: 'RECORDING_HANDBACK_INPUT_UNAVAILABLE', receivers: ['receiver-1'] });
      expect(reopenStore().list()).toEqual([reserved]);
      expect(collector.allowsHome(source)).toBe(true);
    } finally {
      await collector?.close();
    }
  });

  it('fences an armed renewal at the attached display deadline before the watchdog', async () => {
    let collector;
    try {
      const { service, input, advance, reopenStore, now } = await fixture({
        leaseMs: 120_000,
        display: { createToken: () => 'synthetic-display-token' },
        target: { program: { title: 'Fixture program', durationSeconds: 60 } },
        async configureReceiverPort(root, now) {
          const port = createReceiverAcquisitionClient(root);
          await publishRecordingReceiverTopology(root, Buffer.from(JSON.stringify({
            version: 1, collectors: { fixture: { 'ant:0': 'receiver-1' } },
            sources: { 'sensor-1': [{ transport: 'ant', deviceId: 101 }] },
          })), port);
          collector = createFitnessReceiverControl({ root, collectorId: 'fixture', now });
          await collector.listen();
          collector.registerReceiver({ transport: 'ant', key: 'ant:0', acquireHomeInput: () => () => {} });
          return port;
        },
      });
      const { scope, generation, takeId, controllerId, screenId } = input;
      const ref = { generation, takeId };
      await service.reserveRecording(input);
      const acquired = await service.acquireRecordingSources(scope, ref);
      await service.armRecording(scope, ref, acquired);
      advance(4_000);
      await expect(service.renewRecording(scope, ref)).resolves.toMatchObject({ state: 'armed', expiresAt: 125_000 });
      const { displayToken } = await service.bindRecordingDisplay(scope, { ...ref, controllerId, screenId });
      advance(4_000);
      await expect(service.renewRecording(scope, ref)).resolves.toMatchObject({ state: 'armed', expiresAt: 129_000 });
      await service.attachRecordingDisplay(displayToken, { instanceId: scope.instanceId, screenId });
      advance(3_999);
      await expect(service.renewRecording(scope, ref)).resolves.toMatchObject({ state: 'armed', expiresAt: 132_999 });
      advance(1);
      await expect(service.renewRecording(scope, ref)).rejects.toMatchObject({ code: 'DISPLAY_HEARTBEAT_LOST' });
      expect(reopenStore().list()[0]).toMatchObject({
        state: 'interrupted', expiresAt: 132_999, interruption: { reason: 'display-lost', at: now() },
        acquisition: { status: 'blocked' },
      });
      await expect(service.renewRecording(scope, ref)).rejects.toMatchObject({ code: 'TAKE_INTERRUPTED' });
    } finally {
      await collector?.close();
    }
  });

  it('requires exact trusted acquisition and display acknowledgements before recording', async () => {
    const acquisition = Object.freeze({ receiver: 'receiver-1' });
    const display = Object.freeze({ screen: 'garage-demo' });
    const { service, input, station1, reopenStore } = await fixture({
      verifyAcquisition: (grant, receipt) => grant.routes[0].receiverIds[0] === receipt?.receiver && receipt === acquisition,
      verifyDisplay: (grant, receipt) => grant.screenId === receipt?.screen && receipt === display,
    });
    const ref = { generation: input.generation, takeId: input.takeId };
    const { scope } = station1;
    const prepared = await service.reserveRecording(input);
    await expect(service.startRecording(scope, ref, display)).rejects.toMatchObject({ code: 'INVALID_TRANSITION' });
    await expect(service.armRecording(scope, ref, { receiver: 'receiver-1' })).rejects.toMatchObject({ code: 'ACQUISITION_UNCONFIRMED' });
    expect(reopenStore().list()).toEqual([prepared]);
    const armed = await service.armRecording(scope, ref, acquisition);
    expect(armed.state).toBe('armed');
    await expect(service.startRecording(scope, ref, { screen: 'garage-demo' })).rejects.toMatchObject({ code: 'DISPLAY_UNCONFIRMED' });
    expect(reopenStore().list()).toEqual([armed]);
    const recording = await service.startRecording(scope, ref, display);
    expect(recording.state).toBe('recording');
    expect(reopenStore().list()).toEqual([recording]);
  });
});

it('projects selected ANT and BLE samples only after stops and explicit display confirmation', async () => {
  const sourceIds = ['strap', 'bike'];
  const receiverIds = ['ant-receiver', 'ble-receiver'];
  const strapAddress = '00:00:00:00:00:01';
  const displayReceipt = Object.freeze({});
  const homeFrames = [];
  const recordingFrames = [];
  const structuredLogs = [];
  const recordingSamples = {
    accept: event => recordingFrames.push(event),
    discardPending: () => 0,
  };
  let activeReceiver;
  let onStop = () => {};
  let client;
  const { input, service, storeRoot, now, advance, reopenStore } = await fixture({
    target: { routes: [
      { sourceId: 'strap', kind: 'heart-rate', receiverIds },
      { sourceId: 'bike', kind: 'cadence', receiverIds: ['ant-receiver'] },
    ] },
    verifyDisplay: (_grant, receipt) => receipt === displayReceipt,
    async configureReceiverPort(root) {
      // Stage the standalone collector's source tree and the dependency-free
      // projector together, with no access to monorepo imports or dependencies.
      const collectorApp = makeDir(path.dirname(root), 'collector-app');
      const collectorSrc = path.join(collectorApp, 'src');
      cpSync(new URL('../../../fitness/services/fitness-controller/src/', import.meta.url), collectorSrc, { recursive: true });
      const { createReceiverAcquisitionClient } = await import(pathToFileURL(path.join(collectorSrc, 'receiverControl.mjs')).href);
      client = createReceiverAcquisitionClient(root);
      return {
        ...client,
        async stopHomeDelivery(...args) {
          const ack = await client.stopHomeDelivery(...args);
          onStop();
          return ack;
        },
      };
    },
  });

  const collectorApp = path.join(path.dirname(storeRoot), 'collector-app');
  const load = relative => import(pathToFileURL(path.join(collectorApp, relative)).href);
  const [{ ANTPlusManager }, { BLEManager }, { createDataPathHealth, createFitnessDataBroadcaster },
    { createFitnessReceiverControl }, { sanitizeSensorEvent }] = await Promise.all([
    load('src/ant.mjs'), load('src/ble.mjs'), load('src/dataPathHealth.mjs'), load('src/receiverControl.mjs'),
    load('src/recordingSampleProjection.mjs'),
  ]);
  recordingSamples.project = sanitizeSensorEvent;
  const stdout = vi.spyOn(console, 'log').mockImplementation(() => {});
  try {
    const topology = {
      version: 1,
      collectors: { fixture: { 'ant:0': 'ant-receiver', 'ble:hr-scan': 'ble-receiver' } },
      sources: {
        strap: [{ transport: 'ant', deviceId: 101 }, { transport: 'ble', address: strapAddress }],
        bike: [{ transport: 'ant', deviceId: 102 }],
      },
    };
    await publishRecordingReceiverTopology(storeRoot, Buffer.from(JSON.stringify(topology)), client);
    activeReceiver = createFitnessReceiverControl({
      root: storeRoot, collectorId: 'fixture', now,
      recordingSamples,
    });
    await activeReceiver.listen();
    const health = createDataPathHealth({ bootId: 'fixture' });
    const logEvent = (...args) => structuredLogs.push(args);
    const broadcast = createFitnessDataBroadcaster({
      health, openState: 1, allowsHome: activeReceiver.allowsHome, logEvent,
      getSocket: () => ({ readyState: 1, send(frame, done) { homeFrames.push(JSON.parse(frame)); done(); } }),
    });
    const channel = Object.assign(new EventEmitter(), { async startScanner() { return true; } });
    const ant = new ANTPlusManager(broadcast, { ...activeReceiver, logEvent, acquireHomeSource: () => () => {} });
    await ant.setupSensorScanning({ getChannel: () => channel }, 0, {});
    const ble = new BLEManager(broadcast, activeReceiver);
    const releaseBle = activeReceiver.registerReceiver({ transport: 'ble', key: 'ble:hr-scan' });
    let counter = 1;
    const feedAnt = () => {
      channel.emit('data', 'HR', 101, { ComputedHeartRate: 121, BeatCount: counter, privateField: 'fixture' });
      channel.emit('data', 'CAD', 102, { CalculatedCadence: 93, CumulativeCadenceRevolutionCount: counter, InstantaneousPower: 210 });
      counter += 1;
    };
    const injectSelected = () => {
      feedAnt();
      ble._handleHRMessage({ type: 'hr_data', address: strapAddress, timestamp: new Date().toISOString(), data: [0, 122] }, releaseBle);
    };

    const { scope, generation, takeId } = input;
    const ref = { generation, takeId };
    await service.reserveRecording({ ...input, sourceIds, receiverIds });
    onStop = () => {
      injectSelected();
      expect(reopenStore().list()[0].sources).toBeUndefined();
      expect(health.snapshot().receivedCount).toBe(0);
      expect(recordingFrames).toEqual([]);
    };
    const receipt = await service.acquireRecordingSources(scope, ref);
    expect(receipt.stops).toHaveLength(3);
    const [{ sources }] = reopenStore().list();
    expect(sources).toEqual([
      { sourceId: 'strap', kind: 'heart-rate', alias: expect.stringMatching(/^sensor-/) },
      { sourceId: 'bike', kind: 'cadence', alias: expect.stringMatching(/^sensor-/) },
    ]);
    await service.armRecording(scope, ref, receipt);
    injectSelected();
    expect(recordingFrames).toEqual([]);
    await service.startRecording(scope, ref, displayReceipt);

    stdout.mockClear();
    feedAnt();
    injectSelected();
    expect(recordingFrames).toEqual([
      { ...ref, alias: expect.stringMatching(/^sensor-/), kind: 'heart-rate', measuredAt: expect.any(Number), values: { bpm: 121 } },
      { ...ref, alias: expect.stringMatching(/^sensor-/), kind: 'cadence', measuredAt: expect.any(Number), values: { rpm: 93 } },
      { ...ref, alias: expect.stringMatching(/^sensor-/), kind: 'heart-rate', measuredAt: expect.any(Number), values: { bpm: 122 } },
    ]);
    expect(recordingFrames[0].alias).toBe(recordingFrames[2].alias);
    expect(recordingFrames[0].alias).not.toBe(recordingFrames[1].alias);
    expect(homeFrames).toEqual([]);
    expect(health.snapshot().receivedCount).toBe(0);
    expect(structuredLogs).toEqual([]);
    expect(stdout).not.toHaveBeenCalled();

    channel.emit('data', 'PWR', 101, { ComputedHeartRate: 121 });
    channel.emit('data', 'CAD', 101, { CalculatedCadence: 90 });
    expect(activeReceiver.recordingSampleCounts()).toEqual({ rejected: 4 });
    expect(recordingFrames).toHaveLength(3);

    const ordinaryAddress = '00:00:00:00:00:02';
    const readUnmappedMeasurement = vi.fn();
    for (const address of [ordinaryAddress, 'unidentified']) {
      activeReceiver.projectRecordingSample(releaseBle, { transport: 'ble', address }, readUnmappedMeasurement);
    }
    expect(readUnmappedMeasurement).not.toHaveBeenCalled();
    expect(activeReceiver.recordingSampleCounts()).toEqual({ rejected: 6 });
    expect(recordingFrames).toHaveLength(3);
    expect(homeFrames).toEqual([]);
    expect(stdout).not.toHaveBeenCalled();
    expect(structuredLogs).toEqual([]);

    recordingSamples.project = undefined;
    injectSelected();
    recordingSamples.project = () => { throw new Error('fixture projection unavailable'); };
    injectSelected();
    expect(activeReceiver.recordingSampleCounts()).toEqual({ rejected: 9 });
    recordingSamples.project = sanitizeSensorEvent;
    const accept = recordingSamples.accept;
    recordingSamples.accept = async () => { throw new Error('fixture consumer unavailable'); };
    injectSelected();
    await Promise.resolve();
    expect(activeReceiver.recordingSampleCounts()).toEqual({ rejected: 12 });
    recordingSamples.accept = accept;

    releaseBle();
    const restartedBle = activeReceiver.registerReceiver({ transport: 'ble', key: 'ble:hr-scan' });
    ble._handleHRMessage({ type: 'hr_data', address: strapAddress, data: [0, 126] }, restartedBle);
    advance(100);
    injectSelected();
    expect(recordingFrames).toHaveLength(3);
    expect(homeFrames).toEqual([]);
    expect(stdout).not.toHaveBeenCalled();
    expect(structuredLogs).toEqual([]);
    expect(health.snapshot().receivedCount).toBe(0);

    channel.emit('data', 'CAD', 103, { CalculatedCadence: 88 });
    ble.hrMatched.set(ordinaryAddress, 'ordinary-fixture');
    ble._handleHRMessage({ type: 'hr_data', address: ordinaryAddress, data: [0, 125] }, restartedBle);
    expect(homeFrames.map(({ deviceId }) => deviceId)).toEqual([103, 'ble_ordinary-fixture']);
    expect(health.snapshot().receivedCount).toBe(2);
    expect(activeReceiver.recordingSampleCounts()).toEqual({ rejected: 12 });

    await publishRecordingReceiverTopology(storeRoot, Buffer.from(JSON.stringify({
      ...topology, sources: { ...topology.sources, bike: [{ transport: 'ant', deviceId: 104 }] },
    })), client);
    expect(reopenStore().list()[0]).toMatchObject({ state: 'interrupted', acquisition: { status: 'blocked' }, sources });
    channel.emit('data', 'CAD', 104, { CalculatedCadence: 88 });
    injectSelected();
    expect(recordingFrames).toHaveLength(3);
    expect(homeFrames.map(({ deviceId }) => deviceId)).toEqual([103, 'ble_ordinary-fixture']);
    expect(health.snapshot().receivedCount).toBe(2);
  } finally {
    stdout.mockRestore();
    await activeReceiver?.close();
  }
});

const directDevices = {
  'fixture-selected-key': {
    name: 'fixture selected monitor label', address: '00:00:00:00:00:03', type: 'heart_rate',
  },
  'fixture-unrelated-key': {
    name: 'fixture unrelated monitor label', address: '00:00:00:00:00:04', type: 'heart_rate',
  },
};
const [selectedDirectKey, unrelatedDirectKey] = Object.keys(directDevices);
const selectedDirect = directDevices[selectedDirectKey];

async function withDirectMonitorFixture(verify, { selectedType = selectedDirect.type } = {}) {
  const display = Object.freeze({});
  const { input, service, storeRoot, now } = await fixture({
    target: { routes: [{ sourceId: 'sensor-1', kind: 'heart-rate', receiverIds: ['receiver-1'] }] },
    verifyDisplay: (_grant, receipt) => receipt === display,
    configureReceiverPort: createReceiverAcquisitionClient,
  });
  const topology = {
    version: 1,
    collectors: { direct: { [`ble:${selectedDirect.address}`]: 'receiver-1' } },
    sources: { 'sensor-1': [{ transport: 'ble', address: selectedDirect.address }] },
  };
  await publishRecordingReceiverTopology(storeRoot, Buffer.from(JSON.stringify(topology)), createReceiverAcquisitionClient(storeRoot));
  const recordingFrames = [];
  const homeFrames = [];
  const structuredLogs = [];
  const health = createDataPathHealth({ bootId: 'fixture' });
  const controller = createFitnessReceiverControl({
    root: storeRoot, collectorId: 'direct', now,
    recordingSamples: { project: sanitizeSensorEvent, accept: event => recordingFrames.push(event), discardPending: () => 0 },
  });
  const manager = new BLEManager(createFitnessDataBroadcaster({
    health, openState: 1, allowsHome: controller.allowsHome,
    logEvent: (...event) => structuredLogs.push(event),
    getSocket: () => ({ readyState: 1, send(frame, done) { homeFrames.push(JSON.parse(frame)); done(); } }),
  }), controller);
  // Drive the real monitor's process callbacks with lines from a local fixture.
  manager.generateMonitorScript = () => `
import json
import sys
for line in sys.stdin:
    message = json.loads(line)
    stream = sys.stderr if message.get("fixtureStderr") else sys.stdout
    print(message.get("fixtureChunk", line), end="", file=stream, flush=True)
`;
  const children = new Set();
  async function start(key) {
    await manager.startMonitoring(key);
    const child = manager.activeMonitors.get(directDevices[key].address);
    children.add(child);
    child.once('close', () => children.delete(child));
    await send(child, { status: 'listening' });
    return child;
  }
  async function send(child, message) {
    if (message.type === 'data') message = { timestamp: new Date().toISOString(), ...message };
    const line = once(message.fixtureStderr ? child.stderr : child.stdout, 'data');
    child.stdin.write(JSON.stringify(message) + '\n');
    await line;
  }
  async function close(child) {
    const closed = once(child, 'close');
    child.stdin.end();
    await closed;
  }
  const { scope, generation, takeId } = input;
  const ref = { generation, takeId };
  async function acquire() {
    await service.reserveRecording(input);
    const receipt = await service.acquireRecordingSources(scope, ref);
    expect(receipt.stops).toHaveLength(1);
    await service.armRecording(scope, ref, receipt);
  }
  try {
    await controller.listen();
    manager.configureDevices([], {
      ...directDevices, [selectedDirectKey]: { ...selectedDirect, type: selectedType },
    });
    await verify({
      ref, controller, manager, health, homeFrames, recordingFrames, structuredLogs,
      start, send, close, acquire, begin: () => service.startRecording(scope, ref, display),
    });
  } finally {
    await Promise.all([...children].map(close));
    await controller.close();
  }
}

it('projects standard heart-rate frames from the acquired direct BLE monitor', { timeout: 15000 }, async () => {
  const stdout = vi.spyOn(console, 'log').mockImplementation(() => {});
  try {
    await withDirectMonitorFixture(async ({ start, send, acquire, begin, ref, health, homeFrames, recordingFrames, controller, structuredLogs }) => {
      const selected = await start(selectedDirectKey);
      const unrelated = await start(unrelatedDirectKey);
      const sample = { type: 'data', data: [0, 121] };
      await acquire();
      await send(selected, sample);
      expect(recordingFrames).toEqual([]);

      await begin();
      stdout.mockClear();
      await send(selected, sample);
      await send(selected, { type: 'data', data: [2, 121] });
      expect(recordingFrames).toEqual([
        { ...ref, alias: expect.stringMatching(/^sensor-/), kind: 'heart-rate', measuredAt: expect.any(Number), values: { bpm: 121 } },
      ]);
      expect(homeFrames).toEqual([]);
      expect(health.snapshot().receivedCount).toBe(0);
      expect(controller.recordingSampleCounts()).toEqual({ rejected: 1 });
      expect(structuredLogs).toEqual([]);
      expect(stdout).not.toHaveBeenCalled();

      await send(unrelated, { type: 'data', data: [0, 122] });
      expect(homeFrames.map(frame => frame.data.ComputedHeartRate)).toEqual([122]);
      expect(health.snapshot().receivedCount).toBe(1);

      await send(selected, { fixtureChunk: '{"status":"dis' });
      await send(selected, { fixtureChunk: 'connected"}\n' });
      await send(selected, sample);
      expect(recordingFrames).toHaveLength(1);
      await send(selected, { status: 'listening' });
      await send(selected, sample);
      expect(recordingFrames).toHaveLength(1);
      expect(homeFrames).toHaveLength(1);
    });
  } finally {
    stdout.mockRestore();
  }
});

it.each([
  ['malformed', ['{broken}\n']],
  ['unrecognized', ['{}\n']],
  ['overlong', ['x'.repeat(3_000), 'x'.repeat(3_000), '{"status":"listening"}\n']],
])('withholds selected direct BLE data after a %s helper record', { timeout: 15_000 }, async (_kind, chunks) => {
  await withDirectMonitorFixture(async ({ start, send, acquire, begin, homeFrames, recordingFrames }) => {
    const selected = await start(selectedDirectKey);
    const unrelated = await start(unrelatedDirectKey);
    const sample = { type: 'data', data: [0, 121] };
    await acquire();
    await begin();
    await send(selected, sample);
    expect(recordingFrames).toHaveLength(1);
    for (const fixtureChunk of chunks) await send(selected, { fixtureChunk });
    await send(selected, sample);
    await send(unrelated, sample);
    expect(recordingFrames).toHaveLength(1);
    expect(homeFrames).toHaveLength(1);
  });
});

it('keeps selected direct BLE monitor lifecycle diagnostics anonymous while fenced', { timeout: 15000 }, async () => {
  const stdout = vi.spyOn(console, 'log').mockImplementation(() => {});
  const stderr = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    await withDirectMonitorFixture(async ({ start, send, close, acquire, begin, manager, homeFrames, recordingFrames }) => {
      const selected = await start(selectedDirectKey);
      await acquire();
      await begin();
      stdout.mockClear();
      stderr.mockClear();
      manager.configureDevices([], directDevices);
      await manager.startMonitoring(selectedDirectKey);
      expect(manager.activeMonitors.get(selectedDirect.address)).toBe(selected);
      await send(selected, { status: 'found', name: selectedDirect.name });
      await send(selected, { fixtureStderr: selectedDirect.address });
      await close(selected);
      const restarted = await start(selectedDirectKey);
      await send(restarted, { type: 'data', data: [0, 121] });
      const stopped = once(restarted, 'close');
      await manager.stopMonitoring(selectedDirect.address);
      await stopped;

      const diagnostic = JSON.stringify([...stdout.mock.calls, ...stderr.mock.calls]);
      for (const identity of [selectedDirect.name, selectedDirect.address, selectedDirectKey]) {
        expect(diagnostic).not.toContain(identity);
      }
      expect(recordingFrames).toEqual([]);
      expect(homeFrames).toEqual([]);
      expect(diagnostic).toContain(unrelatedDirectKey);

      const unrelated = await start(unrelatedDirectKey);
      await close(unrelated);
      const homeDiagnostic = JSON.stringify(stdout.mock.calls);
      expect(homeDiagnostic).toContain(`Starting BLE monitor for ${directDevices[unrelatedDirectKey].name}`);
      expect(homeDiagnostic).toContain(`BLE monitor for ${directDevices[unrelatedDirectKey].name} stopped`);
    });
  } finally {
    stdout.mockRestore();
    stderr.mockRestore();
  }
});

it('rejects an unsupported direct BLE monitor profile anonymously', { timeout: 15000 }, async () => {
  const stdout = vi.spyOn(console, 'log').mockImplementation(() => {});
  try {
    await withDirectMonitorFixture(async ({ start, send, acquire, begin, homeFrames, recordingFrames, controller }) => {
      const selected = await start(selectedDirectKey);
      await acquire();
      await begin();
      stdout.mockClear();
      await send(selected, { type: 'data', data: [0, 121] });
      expect(recordingFrames).toEqual([]);
      expect(homeFrames).toEqual([]);
      expect(controller.recordingSampleCounts()).toEqual({ rejected: 1 });
      expect(stdout).not.toHaveBeenCalled();
    }, { selectedType: 'jumprope' });
  } finally {
    stdout.mockRestore();
  }
});
