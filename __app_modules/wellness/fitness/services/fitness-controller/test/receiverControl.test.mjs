import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import { chmodSync, lstatSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { ANTPlusManager } from '../src/ant.mjs';
import { BLEManager } from '../src/ble.mjs';
import { BleHeartRateDecoder } from '../src/decoders/heart_rate.mjs';
import { allowsHomeSample, createDataPathHealth, createFitnessDataBroadcaster } from '../src/dataPathHealth.mjs';
import { createFitnessReceiverControl, createReceiverAcquisitionClient } from '../src/receiverControl.mjs';
import { createRecordingGrantFile } from '../../../../recording/server/adapters/RecordingGrantFile.mjs';
import { publishRecordingReceiverTopology } from '../../../../recording/server/composition.mjs';

const ant = deviceId => ({ transport: 'ant', deviceId });
const ble = suffix => ({ transport: 'ble', address: `00:00:00:00:00:0${suffix}` });

async function fixture(t, status = 'blocked') {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'receiver-topology-')));
  const shutdown = [];
  t.after(async () => {
    try { await Promise.all(shutdown.map(close => close())); }
    finally { rmSync(root, { recursive: true, force: true }); }
  });
  function write(name, content) {
    const temporary = path.join(root, name + '.next');
    writeFileSync(temporary, content, { mode: 0o600 });
    renameSync(temporary, path.join(root, name));
  }
  const topology = {
    version: 1,
    collectors: { collector: { 'ant:0': 'receiver-1', 'ble:hr-scan': 'receiver-2' }, peer: { 'ant:0': 'receiver-3' } },
    sources: { selected: [ant(101), ble(1)], other: [ant(103), ble(3)] },
  };
  const topologyFile = 'receiver-topology.json';
  const sourceIds = ['selected'];
  const grant = {
    instanceId: 'station', generation: 'generation', takeId: 'take-1',
    sourceIds,
    routes: sourceIds.map(sourceId => ({ sourceId, receiverIds: ['receiver-1', 'receiver-2'] })),
    ...(status && { acquisition: {
      status, grantId: 'grant-1',
      sourceKeys: ['ant:101', 'ble:00:00:00:00:00:01'],
    } }),
  };
  write('reservations.lock', '');
  write('reservations.json', JSON.stringify({ version: 1, grants: [] }));
  const client = createReceiverAcquisitionClient(root);
  const publishTopology = next => publishRecordingReceiverTopology(root, Buffer.from(JSON.stringify(next)), client);
  await publishTopology(topology);
  const ledger = JSON.parse(readFileSync(path.join(root, 'reservations.json'), 'utf8'));
  write('reservations.json', JSON.stringify({ ...ledger, grants: [grant] }));
  const reopen = () => createFitnessReceiverControl({ root, collectorId: 'collector' });
  return {
    controller: reopen(), reopen, topology, root, client, grant, publishTopology,
    closeAfter: close => shutdown.push(close),
    writeTopology: content => write(topologyFile, content),
    removeTopology: () => rmSync(path.join(root, topologyFile)),
  };
}

for (const status of ['blocked', 'acquired']) {
  test(`authorized remaps retain all selected identities for a ${status} grant`, async t => {
    const { controller, reopen, topology, publishTopology } = await fixture(t, status);
    const peer = reopen();
    const allows = origin => allowsHomeSample(controller.allowsHome, origin);
    assert.equal(allows(ant(101)), false);
    assert.equal(allows(ant(102)), true);
    assert.equal(allows(ble(1)), false);
    assert.equal(allows(ble(2)), true);

    const health = createDataPathHealth({ bootId: 'topology-test' });
    const frames = [];
    const diagnostic = [];
    const stdout = t.mock.method(console, 'log', () => {});
    const broadcast = createFitnessDataBroadcaster({
      health, openState: 1, allowsHome: controller.allowsHome,
      getSocket: () => ({
        readyState: 1,
        send(frame, done) { frames.push(JSON.parse(frame)); done(); },
      }),
      logEvent: (...args) => diagnostic.push(args),
    });
    const scanner = new ANTPlusManager(broadcast, { ...controller, logEvent: (...args) => diagnostic.push(args) });
    const channel = Object.assign(new EventEmitter(), { async startScanner() { return true; } });
    await scanner.setupSensorScanning({ getChannel: () => channel }, 0, {});
    const bleManager = new BLEManager(broadcast, controller);
    bleManager.hrMatched.set(ble(2).address, 'fixture');
    const decoder = new BleHeartRateDecoder();
    stdout.mock.resetCalls();

    await publishTopology({ ...topology, sources: { ...topology.sources, selected: [ant(102), ble(2)] } });
    await publishTopology({ ...topology, sources: { ...topology.sources, selected: [ant(104), ble(4)] } });
    channel.emit('detect', 'HR', 102);
    channel.emit('data', 'HR', 102, { ComputedHeartRate: 250 });
    channel.emit('data', 'HR', 101, { ComputedHeartRate: 250 });
    bleManager._handleHRMessage({ type: 'hr_data', address: ble(2).address, data: [0, 142] });
    bleManager.handleMessage(ble(2).address, { type: 'data', data: [0, 142] }, decoder);
    broadcast({ type: 'ant', deviceId: 102 }, ant(102));
    assert.deepEqual(frames, []);
    assert.deepEqual(diagnostic, []);
    assert.equal(stdout.mock.callCount(), 0);
    assert.equal(decoder.lastPacketTime, null);
    assert.equal(bleManager.hrDecoders.size, 0);
    assert.equal(health.snapshot().receivedCount, 0);

    channel.emit('data', 'CAD', 101, { CalculatedCadence: 84 });
    channel.emit('data', 'CAD', 102, { CalculatedCadence: 84 });
    channel.emit('data', 'CAD', 104, { CalculatedCadence: 84 });
    channel.emit('data', 'CAD', 103, { CalculatedCadence: 84 });
    assert.equal(health.snapshot().receivedCount, 1);
    assert.deepEqual(frames.map(({ deviceId }) => deviceId), [103]);

    for (const receiver of [controller, peer, reopen()]) {
      for (const origin of [ant(101), ant(102), ant(104), ble(1), ble(2), ble(4)]) {
        assert.equal(allowsHomeSample(receiver.allowsHome, origin), false);
      }
      assert.equal(allowsHomeSample(receiver.allowsHome, ant(103)), true);
    }
  });
}

for (const [name, change] of [
  ['lost', ({ removeTopology }) => removeTopology()],
  ['malformed', ({ writeTopology }) => writeTopology('{')],
  ['ambiguous', ({ topology, writeTopology }) => writeTopology(JSON.stringify({
    ...topology, sources: { ...topology.sources, other: [ant(101)] },
  }))],
  ['missing a fenced source alias', ({ topology, writeTopology }) => writeTopology(JSON.stringify({
    ...topology, sources: { other: topology.sources.other },
  }))],
]) {
  test(`a live collector blocks ingress when the topology is ${name}`, async t => {
    const state = await fixture(t);
    const allows = origin => allowsHomeSample(state.controller.allowsHome, origin);
    assert.equal(allows(ant(103)), true);
    change(state);
    assert.equal(allows(ant(101)), false);
    assert.equal(allows(ant(102)), false);
    assert.equal(allows(ant(103)), false);
    assert.equal(allows(ble(2)), false);

    state.writeTopology(JSON.stringify(state.topology));
    assert.equal(allows(ant(101)), false);
    assert.equal(allows(ant(103)), false);
    assert.equal(state.reopen().allowsHome(ant(103)), false);
  });
}

test('an inert reservation leaves ordinary home ingress available during topology maintenance', async t => {
  const { controller, removeTopology } = await fixture(t, null);
  const allows = origin => allowsHomeSample(controller.allowsHome, origin);
  assert.equal(allows(ant(101)), true);
  removeTopology();
  assert.equal(allows(ant(101)), true);
  assert.equal(allows(ble(1)), true);
});

test('failed topology publication leaves the active fence closed after restart', async t => {
  const { root, client, reopen, topology, publishTopology } = await fixture(t);
  const failing = { ...client, prepareTopologyUpdate(ledger, bytes) {
    const update = client.prepareTopologyUpdate(ledger, bytes);
    return { ...update, readPublishedStamp() { throw new Error('fixture interruption'); } };
  } };
  const ledgerFile = path.join(root, 'reservations.json');
  const previous = readFileSync(ledgerFile);
  const next = { ...topology, sources: { ...topology.sources, selected: [ant(102)] } };
  await assert.rejects(publishRecordingReceiverTopology(root, Buffer.from(JSON.stringify(next)), failing), /fixture interruption/);
  assert.deepEqual(readFileSync(ledgerFile), previous);
  assert.equal(reopen().allowsHome(ant(102)), false);
  assert.equal(reopen().allowsHome(ant(103)), false);
  await assert.rejects(publishTopology(topology));
  assert.equal(reopen().allowsHome(ant(103)), false);
});

test('the exact handback guard exposes the durable union without pausing unrelated input', async t => {
  const { reopen, root, client, grant, topology, publishTopology, writeTopology } = await fixture(t);
  await publishTopology({ ...topology, sources: { ...topology.sources, selected: [ant(102), ble(2)] } });
  await publishTopology({ ...topology, sources: { ...topology.sources, selected: [ant(104)] } });
  const ledger = readFileSync(path.join(root, 'reservations.json'), 'utf8');

  const receiverModule = new URL('../src/receiverControl.mjs', import.meta.url).href;
  const result = execFileSync(process.execPath, ['--input-type=module', '-e', [
    'const { createFitnessReceiverControl } = await import(process.argv[1]);',
    "const receiver = createFitnessReceiverControl({ root: process.argv[2], collectorId: 'collector' });",
    "process.stdout.write(JSON.stringify([102, 103].map(deviceId => receiver.allowsHome({ transport: 'ant', deviceId }))));",
  ].join('\n'), receiverModule, root], { encoding: 'utf8' });
  assert.deepEqual(JSON.parse(result), [false, true]);

  const peer = reopen();
  const physicalKeys = await createRecordingGrantFile(root).exclusive(() =>
    client.withFencedIdentities(grant, async (keys, assertTopologyCurrent) => {
      await Promise.resolve();
      assert.equal(peer.allowsHome(ant(103)), true);
      assert.equal(peer.allowsHome(ant(102)), false);
      assertTopologyCurrent();
      return [...keys].sort();
    }));

  assert.deepEqual(physicalKeys, ['ant:101', 'ant:102', 'ant:104', 'ble:00:00:00:00:00:01', 'ble:00:00:00:00:00:02']);
  assert.equal(peer.allowsHome(ant(102)), false);
  assert.equal(peer.allowsHome(ant(103)), true);
  assert.equal(readFileSync(path.join(root, 'reservations.json'), 'utf8'), ledger);
  await assert.rejects(client.withFencedIdentities({ ...grant, generation: 'wrong-generation' },
    () => assert.fail('A different generation cannot enter the handback guard')));
  await assert.rejects(client.withFencedIdentities(grant, (_keys, assertTopologyCurrent) => {
    writeTopology(JSON.stringify(topology));
    assertTopologyCurrent();
  }), /Fitness receiver control unavailable/);
});

test('the trusted writer rejects incomplete mapping, roster changes, and reuse of fenced identities', async t => {
  const { controller, reopen, topology, publishTopology } = await fixture(t);
  await assert.rejects(publishTopology({ ...topology, sources: { other: topology.sources.other } }));
  await assert.rejects(publishTopology({ ...topology, collectors: { collector: topology.collectors.collector } }));
  await assert.rejects(publishTopology({
    ...topology, sources: { selected: [ant(102)], other: [ant(101)] },
  }));
  assert.equal(controller.allowsHome(ant(101)), false);
  assert.equal(reopen().allowsHome(ant(103)), true);
});

for (const status of ['blocked', 'acquired']) {
  test('two unobserved remaps close ingress across restart for a ' + status + ' grant', async t => {
    const { controller, reopen, topology, writeTopology, publishTopology, root } = await fixture(t, status);
    assert.equal(controller.allowsHome(ant(103)), true);
    writeTopology(JSON.stringify({ ...topology, sources: { ...topology.sources, selected: [ant(102)] } }));
    writeTopology(JSON.stringify({ ...topology, sources: { ...topology.sources, selected: [ant(104)] } }));

    for (const receiver of [controller, reopen()]) {
      assert.equal(receiver.allowsHome(ant(102)), false);
      assert.equal(receiver.allowsHome(ant(101)), false);
      assert.equal(receiver.allowsHome(ant(104)), false);
      assert.equal(receiver.allowsHome(ant(103)), false);
    }
    await assert.rejects(publishTopology(topology));
    // Restoring the old bytes in place is still an untrusted file identity.
    writeFileSync(path.join(root, 'receiver-topology.json'), JSON.stringify(topology));
    assert.equal(reopen().allowsHome(ant(102)), false);
    assert.equal(reopen().allowsHome(ant(103)), false);
  });
}

test('restoring the original bytes on the original inode cannot restore trust', async t => {
  const { root, topology, controller, reopen, publishTopology } = await fixture(t);
  const topologyFile = path.join(root, 'receiver-topology.json');
  const inode = lstatSync(topologyFile, { bigint: true }).ino;
  const original = readFileSync(topologyFile);
  writeFileSync(topologyFile, JSON.stringify({ ...topology, sources: { ...topology.sources, selected: [ant(102)] } }));
  writeFileSync(topologyFile, original);
  assert.equal(lstatSync(topologyFile, { bigint: true }).ino, inode);
  assert.deepEqual(readFileSync(topologyFile), original);
  for (const receiver of [controller, reopen()]) {
    assert.equal(receiver.allowsHome(ant(102)), false);
    assert.equal(receiver.allowsHome(ant(103)), false);
  }
  await assert.rejects(publishTopology(topology));
});

test('healthy peer collectors admit all concurrent unrelated inputs without shared writes', { timeout: 10000 }, async t => {
  const { root } = await fixture(t);
  const before = lstatSync(root, { bigint: true }).ctimeNs;
  const receiverModule = new URL('../src/receiverControl.mjs', import.meta.url).href;
  const script = [
    'const { createFitnessReceiverControl } = await import(process.argv[1]);',
    'const receiver = createFitnessReceiverControl({ root: process.argv[2], collectorId: process.argv[3] });',
    "process.once('message', () => {",
    "  const origin = { transport: 'ant', deviceId: 103 };",
    '  const count = Array.from({ length: 40 }, () => receiver.allowsHome(origin)).filter(Boolean).length;',
    '  process.send(count, () => process.disconnect());',
    '});',
    "process.send('ready');",
  ].join('\n');
  const children = ['collector', 'peer'].map(collector => spawn(process.execPath,
    ['--input-type=module', '-e', script, receiverModule, root, collector],
    { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] }));
  t.after(() => { for (const child of children) if (child.exitCode === null) child.kill(); });
  assert.deepEqual(await Promise.all(children.map(async child => (await once(child, 'message'))[0])), ['ready', 'ready']);
  const votes = children.map(async child => (await once(child, 'message'))[0]);
  for (const child of children) child.send('go');
  assert.deepEqual(await Promise.all(votes), [40, 40]);
  assert.equal(lstatSync(root, { bigint: true }).ctimeNs, before);
});

test('bounds pending writes per receiver and cancels only the selected route on quiet acknowledgement', { timeout: 10000 }, async t => {
  const { root, client, controller, grant, closeAfter } = await fixture(t, 'acquired');
  const file = createRecordingGrantFile(root);
  const bleRegistration = controller.registerReceiver({ transport: 'ble', key: 'ble:hr-scan' });
  const antRegistration = controller.registerReceiver({ transport: 'ant', key: 'ant:0' });
  const peer = createFitnessReceiverControl({ root, collectorId: 'peer' });
  closeAfter(() => controller.close());
  closeAfter(() => peer.close());
  await Promise.all([controller.listen(), peer.listen()]);
  const receivers = await client.enumerateReceivers('selected', {});
  const receiver = receivers.find(candidate => candidate.id === 'receiver-2');
  const activeReceivers = receivers.filter(candidate => ['receiver-1', 'receiver-2'].includes(candidate.id));
  const sampleSocket = path.join(root, 'samples.sock');
  const heldAnt = Promise.withResolvers();
  const heldBle = Promise.withResolvers();
  const readings = [];
  const samples = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const { receiverId, event } = JSON.parse(Buffer.concat(chunks));
    readings.push([receiverId, event.values.bpm]);
    (receiverId === 'receiver-1' ? heldAnt : heldBle).resolve(response);
  });
  await new Promise((resolve, reject) => samples.once('error', reject).listen(sampleSocket, resolve));
  chmodSync(sampleSocket, 0o600);
  closeAfter(() => {
    samples.closeAllConnections();
    return new Promise(resolve => samples.close(resolve));
  });
  const { instanceId, generation, takeId } = grant;
  const identity = { grantId: grant.acquisition.grantId, instanceId, generation, takeId,
    sourceId: 'selected', receiverId: receiver.id, registrationId: receiver.registrationId, acquisitionId: 'fixture-acquisition' };
  const recording = {
    ...grant, state: 'recording', participantId: 'popeye', expiresAt: Date.now() + 30_000,
    sources: [{ sourceId: 'selected', kind: 'heart-rate', alias: 'sensor-selected' }],
    acquisition: { ...grant.acquisition, stops: activeReceivers.map(entry => ({ sourceId: 'selected', ...entry })) },
  };
  const install = updated => file.exclusive(({ ledger, persist }) => persist({ ...ledger, grants: [updated] }));
  await install(recording);
  await assert.rejects(client.closeRecordingDelivery(receiver, identity, {}));
  const projectAnt = (bpm, counter) => controller.projectRecordingSample(antRegistration, ant(101), () => ({
    kind: 'heart-rate', measuredAt: Date.now(), values: { bpm }, counter,
  }));
  projectAnt(151, 1);
  const antResponse = await heldAnt.promise;
  projectAnt(154, 2);
  controller.projectRecordingSample(bleRegistration, ble(1), () => ({
    kind: 'heart-rate', measuredAt: Date.now(), values: { bpm: 157 },
  }));
  const bleResponse = await heldBle.promise;
  assert.deepEqual(readings, [['receiver-1', 151], ['receiver-2', 157]]);
  const aborted = once(bleResponse, 'close');
  await install({ ...recording, state: 'ended', acquisition: { ...grant.acquisition, status: 'blocked' } });
  const receipt = await client.closeRecordingDelivery(receiver, identity, {});
  assert.deepEqual(receipt, { ...identity, quiet: true, discardedEvents: 1 });
  await aborted;
  assert.equal(antResponse.destroyed, false);
  antResponse.writeHead(204).end();
  assert.deepEqual(await client.closeRecordingDelivery(receiver, identity, {}), receipt);
  assert.deepEqual(readings, [['receiver-1', 151], ['receiver-2', 157]]);
  assert.equal(controller.allowsHome(ble(1)), false);
  assert.equal(controller.allowsHome(ble(3)), true);
});
test('queued advancing ANT observations from the old scanner do not enter the returned home session', async t => {
  const { root, client, controller, grant, closeAfter } = await fixture(t);
  const file = createRecordingGrantFile(root);
  const peer = createFitnessReceiverControl({ root, collectorId: 'peer' });
  closeAfter(() => controller.close());
  closeAfter(() => peer.close());
  await Promise.all([controller.listen(), peer.listen()]);
  const frames = [];
  const broadcaster = createFitnessDataBroadcaster({
    health: createDataPathHealth({ bootId: 'fixture' }), openState: 1, homeAdmission: controller.homeAdmission,
    getSocket: () => ({ readyState: 1, send(frame, done) { frames.push(JSON.parse(frame)); done(); } }),
  });
  const scanner = new ANTPlusManager(broadcaster, controller);
  const channel = Object.assign(new EventEmitter(), { async startScanner() { return true; } });
  await scanner.setupSensorScanning({ getChannel: () => channel }, 0, {});
  const emit = (deviceId, count, rpm) => channel.emit('data', 'CAD', deviceId, {
    CalculatedCadence: rpm, CumulativeCadenceRevolutionCount: count,
  });
  const delayed = [() => emit(101, 24, 98), () => emit(101, 25, 99)];
  const receiver = (await client.enumerateReceivers('selected', {})).find(candidate => candidate.id === 'receiver-1');
  const { instanceId, generation, takeId } = grant;
  await file.exclusive(({ ledger, persist }) => persist({ ...ledger, grants: [{ ...grant, state: 'ended' }] }));
  const receipt = await client.closeRecordingDelivery(receiver, {
    grantId: grant.acquisition.grantId, instanceId, generation, takeId, sourceId: 'selected',
    receiverId: receiver.id, registrationId: receiver.registrationId, acquisitionId: 'fixture-attempt',
  }, {});
  assert.equal(receipt.quiet, false);
  assert.equal(receipt.inputAcquisitionUnavailable, true);
  assert.equal(controller.allowsHome(ant(101)), false);
  assert.equal(controller.allowsHome(ant(103)), true);
  await file.exclusive(({ ledger, persist }) => persist({ ...ledger, grants: [], handbacks: [{
    id: 'new-home', sourceKeys: grant.acquisition.sourceKeys, releasedAt: Date.now() - 1,
  }] }));
  for (const deliver of delayed) deliver();
  emit(103, 40, 82);
  assert.deepEqual(frames.map(frame => frame.deviceId), [103]);
});
