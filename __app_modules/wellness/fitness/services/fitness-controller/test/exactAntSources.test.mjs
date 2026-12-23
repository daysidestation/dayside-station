import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { createExactAntSources } from '../src/exactAntSources.mjs';
import { createFitnessAntReceiver } from '../src/fitnessAntRuntime.mjs';
import { createFitnessReceiverControl, createReceiverAcquisitionClient } from '../src/receiverControl.mjs';
import { createDataPathHealth, createFitnessDataBroadcaster } from '../src/dataPathHealth.mjs';
import { sanitizeSensorEvent } from '../src/recordingSampleProjection.mjs';
import { createRecordingGrantStore } from '../../../../recording/server/application/RecordingGrantStore.mjs';
import { createRecordingHandbackService } from '../../../../recording/server/application/RecordingHandbackService.mjs';
import { verifyCurrentReceiverRegistrations } from '../../../../recording/server/application/SourceAcquisitionService.mjs';
import { createRecordingGrantFile, provisionRecordingGrantFile } from '../../../../recording/server/adapters/RecordingGrantFile.mjs';
import { publishRecordingReceiverTopology } from '../../../../recording/server/composition.mjs';

const profiles = { HR: class { constructor(id) { this.id = id; } }, CAD: class { constructor(id) { this.id = id; } } };
const configuration = { type: 'receive', transmissionType: 0, timeout: 255, frequency: 57, period: 8070 };
for (const [profile, Sensor] of Object.entries(profiles)) {
  Sensor.prototype.getChannelConfiguration = () => configuration;
  Sensor.prototype.getDeviceID = function () { return this.id; };
  Sensor.prototype.getDeviceType = () => profile === 'HR' ? 120 : 122;
}
const messageIds = {
  assignChannel: 66, setDevice: 81, searchChannel: 68, setFrequency: 69, setPeriod: 67,
  libConfig: 110, openChannel: 75, closeChannel: 76, unassignChannel: 65,
};
const commands = Object.fromEntries(Object.keys(messageIds).map(action => [
  action, (slot, ...args) => Object.assign(Buffer.from([0xa4, 1, messageIds[action], slot]), { action, slot, args }),
]));

function stick(capacity = 3) {
  const allocated = new Map();
  const history = [];
  const channels = [];
  let nextFault;
  const device = {
    async open() { return true; },
    async close() {},
    getMaxChannels: () => capacity,
    getChannel() {
      const index = Array.from({ length: capacity }, (_, slot) => slot).find(slot => !allocated.has(slot));
      if (index === undefined) return null;
      const channel = Object.assign(new EventEmitter(), {
        getChannelNo: () => index,
        attach(sensor) { this.sensor = sensor; },
        detach() { this.sensor = undefined; },
      });
      channels.push(channel);
      allocated.set(index, channel);
      return channel;
    },
    freeChannel(channel) {
      assert.equal(allocated.get(channel.getChannelNo()), channel);
      allocated.delete(channel.getChannelNo());
    },
    write(packet) {
      history.push(packet);
      if (nextFault === packet.action) {
        nextFault = undefined;
        // This asynchronous status can satisfy the driver's generic queue
        // but must not certify the missing command response.
        queueMicrotask(() => allocated.get(packet.slot)?.emit('status', { msg: 1, code: 5 }));
        return;
      }
      const status = packet.action === 'closeChannel' ? { msg: 1, code: 7 } : { msg: packet.readUInt8(2), code: 0 };
      queueMicrotask(() => allocated.get(packet.slot)?.emit('status', status));
    },
  };
  return { device, history, channels, allocated, lose(action) { nextFault = action; } };
}

const equipment = [{ deviceId: 101, profile: 'HR' }, { deviceId: 102, profile: 'CAD' }];

test('renews only one ANT source, proves closure before open and keeps old callbacks off the new producer', async () => {
  const hardware = stick();
  const input = createExactAntSources({ ...hardware, equipment, profiles, commands });
  const first = [];
  const other = [];
  const returned = [];
  await input.acquire(101, (...args) => first.push(args));
  await input.acquire(102, (...args) => other.push(args));
  const [old, unrelated] = hardware.channels;
  const delayed = old.listeners('data')[0];
  old.emit('data', 'HR', 101, { BeatCount: 1 });
  await input.acquire(101, (...args) => returned.push(args));
  const replacement = hardware.channels.at(-1);
  assert.notEqual(replacement.getChannelNo(), old.getChannelNo());
  assert.deepEqual(hardware.history.slice(-9).map(entry => entry.action), [
    'closeChannel', 'unassignChannel', 'assignChannel', 'setDevice', 'searchChannel', 'setFrequency', 'setPeriod', 'libConfig', 'openChannel',
  ]);
  delayed('HR', 101, { BeatCount: 2 });
  delayed('HR', 101, { BeatCount: 3 });
  unrelated.emit('data', 'CAD', 102, { CumulativeCadenceRevolutionCount: 1 });
  replacement.emit('data', 'HR', 101, { BeatCount: 4 });
  assert.equal(first.length, 1);
  assert.equal(other.length, 1);
  assert.deepEqual(returned, [['HR', { BeatCount: 4 }]]);
  await input.close();
});

test('refuses insufficient capability, quarantines an unconfirmed release and recovers on a later exact acknowledgement', async () => {
  for (const capacity of [undefined, NaN, Infinity, '8', 2, 256]) {
    const insufficient = stick(capacity === undefined ? 2 : capacity);
    insufficient.device.getMaxChannels = () => capacity;
    assert.throws(() => createExactAntSources({ ...insufficient, equipment, profiles, commands }), /ANT.*capacity/i);
    assert.equal(insufficient.channels.length, 0);
  }
  const hardware = stick();
  const input = createExactAntSources({ ...hardware, equipment, profiles, commands });
  const observe = () => {};
  await input.acquire(101, observe);
  await input.acquire(102, observe);
  const old = hardware.channels[0];
  hardware.lose('closeChannel');
  await assert.rejects(input.acquire(101, observe));
  assert.equal(hardware.allocated.get(old.getChannelNo()), old);
  assert.equal(hardware.allocated.size, 2);
  old.emit('status', { msg: 1, code: 7 });
  await input.acquire(101, observe);
  assert.equal(hardware.allocated.size, 2);
  assert.notEqual(hardware.channels.at(-1).getChannelNo(), old.getChannelNo());
  await input.close();
});

test('ignores asynchronous transfer completion when channel open is unconfirmed', async () => {
  const hardware = stick();
  const input = createExactAntSources({ ...hardware, equipment, profiles, commands });
  const observations = [];
  hardware.lose('openChannel');
  await assert.rejects(input.acquire(101, (...frame) => observations.push(frame)));
  const first = hardware.channels[0];
  assert.equal(first.listeners('data').length, 0);
  assert.equal(hardware.allocated.size, 0);
  await input.acquire(101, (...frame) => observations.push(frame));
  hardware.channels.at(-1).emit('data', 'HR', 101, { BeatCount: 1 });
  assert.equal(observations.length, 1);
  await input.close();
});

test('a lost unassignment acknowledgment does not free a slot for a later producer', async () => {
  const hardware = stick();
  const input = createExactAntSources({ ...hardware, equipment, profiles, commands });
  const observe = () => {};
  await input.acquire(101, observe);
  await input.acquire(102, observe);
  const old = hardware.channels[0];
  hardware.lose('unassignChannel');
  await assert.rejects(input.acquire(101, observe));
  assert.equal(hardware.allocated.get(old.getChannelNo()), old);
  await assert.rejects(input.acquire(101, observe));
  assert.equal(hardware.allocated.get(old.getChannelNo()), old);
  old.emit('status', { msg: 65, code: 0 });
  await input.acquire(101, observe);
  assert.notEqual(hardware.channels.at(-1).getChannelNo(), old.getChannelNo());
  await input.close();
});

test('production exact receiver composition returns fresh input, supports a second recording and preserves an unrelated channel', { timeout: 15000 }, async t => {
  const root = realpathSync(mkdtempSync('/tmp/exact-ant-'));
  const hardware = stick(4);
  const selected = [{ sourceId: 'strap', kind: 'heart-rate', receiverIds: ['strap-receiver'] },
    { sourceId: 'bike', kind: 'cadence', receiverIds: ['bike-receiver'] }];
  const inventory = [...equipment, { deviceId: 103, profile: 'CAD' }];
  const topology = {
    version: 1, collectors: { fixture: {
      'ant:device:101': 'strap-receiver', 'ant:device:102': 'bike-receiver', 'ant:device:103': 'other-receiver',
    } },
    sources: {
      strap: [{ transport: 'ant', deviceId: 101 }], bike: [{ transport: 'ant', deviceId: 102 }],
      other: [{ transport: 'ant', deviceId: 103 }],
    },
  };
  const log = t.mock.method(console, 'log', () => assert.fail('Exact mode must not print equipment diagnostics'));
  let controller, ant;
  t.after(async () => {
    log.mock.restore();
    try { await controller?.close(); await ant?.cleanup(); }
    finally { rmSync(root, { recursive: true, force: true }); }
  });
  provisionRecordingGrantFile(root);
  const client = createReceiverAcquisitionClient(root);
  await publishRecordingReceiverTopology(root, Buffer.from(JSON.stringify(topology)), client);
  const home = [];
  const privateInput = [];
  controller = createFitnessReceiverControl({
    root, collectorId: 'fixture', recordingSamples: {
      project: sanitizeSensorEvent,
      accept(event, proof) { privateInput.push({ event, participantId: proof.participantId }); },
      discardPending: () => 0,
    },
  });
  await controller.listen();
  const inventoryFile = path.join(root, 'exact-ant-fixture.json');
  writeFileSync(inventoryFile, JSON.stringify({
    version: 1, sticks: [{ deviceIndex: 0, sources: [...inventory, inventory[0]] }],
  }), { mode: 0o600 });
  assert.throws(() => createFitnessAntReceiver({ mode: 'exact', receiverControl: controller }), /receiver control unavailable/i);
  writeFileSync(inventoryFile, JSON.stringify({
    version: 1, sticks: [{ deviceIndex: 0, sources: inventory }],
  }), { mode: 0o600 });
  ant = createFitnessAntReceiver({
    mode: 'exact', receiverControl: controller, antHardware: { createDevice: () => hardware.device, profiles, commands },
    broadcast: createFitnessDataBroadcaster({
      health: createDataPathHealth({ bootId: 'fixture' }), openState: 1, homeAdmission: controller.homeAdmission,
      getSocket: () => ({ readyState: 1, send(frame, done) { home.push(JSON.parse(frame)); done(); } }),
    }),
  });
  assert.equal(await ant.initialize(), true);
  const tracks = [
    { logical: selected[0], expected: 'strap-receiver', kind: 'heart-rate' },
    { logical: selected[1], expected: 'bike-receiver', kind: 'cadence' },
  ];
  for (const { logical, expected, kind } of tracks) {
    const [receiver, ...extra] = await client.enumerateReceivers(logical.sourceId, { includeReturnCapability: true });
    assert.equal(extra.length, 0);
    assert.equal(receiver.id, expected);
    assert.equal(receiver.sensorKind, kind);
    assert.equal(receiver.returnCapable, true);
  }
  const fixtureState = createRecordingGrantFile(root);
  const store = createRecordingGrantStore(fixtureState);
  const scope = { instanceId: 'fixture', generation: 'generation' };
  let afterQuiet;
  const service = createRecordingHandbackService({
    store, receiverPort: {
      ...client,
      async closeRecordingDelivery(receiver, identity, options) {
        const reply = await client.closeRecordingDelivery(receiver, identity, options);
        afterQuiet?.(reply);
        return reply;
      },
    }, now: Date.now, neutralize() {},
    withTakeHandback: (_scope, _takeId, operation) => operation({ assertCurrent() {}, closeTake() {} }),
  });
  const receiverIds = selected.flatMap(route => route.receiverIds);
  async function begin(takeId) {
    const grant = { ...scope, id: 'grant-' + takeId, takeId, state: 'preparing', expiresAt: Date.now() + 30_000,
      participantId: 'popeye', roomId: 'room', screenId: 'screen', controllerId: 'controller', programId: 'program',
      sourceIds: selected.map(route => route.sourceId), receiverIds, routes: selected,
    };
    const acquisition = { ...client.captureFence(grant), grantId: grant.id, status: 'blocked' };
    await store.reserve(grant, publish => publish({ ...grant, acquisition }));
    const stops = [];
    for (const { sourceId } of selected) {
      const [entry] = await client.enumerateReceivers(sourceId, {});
      const identity = { ...scope, takeId, grantId: grant.id, sourceId, receiverId: entry.id, registrationId: entry.registrationId };
      assert.equal((await client.stopHomeDelivery(entry, sourceId, identity, {})).stopped, true);
      stops.push({ sourceId, ...entry });
    }
    await store.update(grant, (_grant, save) => save({
      state: 'recording', acquisition: { ...acquisition, status: 'acquired', stops },
      sources: selected.map(({ sourceId, kind }) => ({ sourceId, kind, alias: 'sensor-' + sourceId })),
    }));
    return grant;
  }
  const feed = (channel, profile, number, count) => channel.emit('data', profile, number, profile === 'HR'
    ? { BeatCount: count, ComputedHeartRate: 142 }
    : { CumulativeCadenceRevolutionCount: count, CalculatedCadence: count + 70 });
  const firstStrap = hardware.channels[0];
  const firstBike = hardware.channels[1];
  const unrelated = hardware.channels[2];
  const staleStrap = firstStrap.listeners('data')[0];
  const staleBike = firstBike.listeners('data')[0];
  feed(firstBike, 'CAD', 102, 1);
  feed(unrelated, 'CAD', 103, 1);
  assert.equal(home.length, 2);
  const first = await begin('first');
  assert.equal(home.length, 2);
  feed(firstStrap, 'HR', 101, 1);
  feed(firstStrap, 'HR', 101, 2);
  feed(firstBike, 'CAD', 102, 2);
  feed(firstBike, 'CAD', 102, 3);
  assert.equal(privateInput.length, 2);
  assert.ok(privateInput.every(record => record.participantId === 'popeye'));
  assert.equal(home.length, 2);
  await service.endTake(scope, first.takeId, 'operator-ended', first.id);
  hardware.lose('closeChannel');
  const back = { grantId: first.id, receivers: receiverIds, operatorConfirmed: true };
  const pending = await service.handbackToHome(scope, back);
  assert.equal(pending.restored, false);
  feed(unrelated, 'CAD', 103, 4);
  assert.equal(home.length, 3);
  const timedOut = hardware.history.find(event => event.action === 'closeChannel');
  hardware.allocated.get(timedOut.slot).emit('status', { msg: 1, code: 7 });
  const current = number => [...hardware.allocated.values()].find(channel => channel.sensor?.id === number);
  afterQuiet = reply => {
    if (reply.receiverId === 'strap-receiver' && reply.quiet) {
      afterQuiet = undefined;
      current(101).emit('status', { msg: 1, code: 7 });
    }
  };
  const closedWhileReturning = await service.handbackToHome(scope, back);
  assert.equal(closedWhileReturning.restored, false);
  assert.equal(store.list().length, 1);
  const receipt = await service.handbackToHome(scope, back);
  assert.equal(receipt.restored, true);
  staleStrap('HR', 101, { BeatCount: 9, ComputedHeartRate: 166 });
  staleBike('CAD', 102, { CumulativeCadenceRevolutionCount: 9, CalculatedCadence: 99 });
  assert.equal(home.length, 3);
  feed(current(102), 'CAD', 102, 5);
  assert.equal(home.at(-1).homeSessionId, receipt.homeSessionId);
  assert.equal(home.length, 4);

  const second = await begin('second');
  feed(current(101), 'HR', 101, 5);
  feed(current(101), 'HR', 101, 6);
  feed(current(102), 'CAD', 102, 6);
  feed(current(102), 'CAD', 102, 7);
  assert.equal(home.length, 4);
  assert.deepEqual(privateInput.map(record => record.event.takeId), ['first', 'first', 'second', 'second']);
  const [recording] = store.list();
  assert.equal(await verifyCurrentReceiverRegistrations(recording, client), true);
  current(101).emit('status', { msg: 1, code: 7 });
  assert.equal(await verifyCurrentReceiverRegistrations(recording, client), false);
  const [unavailable] = await client.enumerateReceivers('strap', {});
  assert.equal(unavailable.registrationId, null);
  await service.endTake(scope, second.takeId, 'operator-ended', second.id);
  const returned = await service.handbackToHome(scope, { ...back, grantId: second.id });
  assert.equal(returned.restored, true);
  assert.notEqual(returned.homeSessionId, receipt.homeSessionId);
  const [renewed] = await client.enumerateReceivers('strap', {});
  assert.notEqual(renewed.registrationId, recording.acquisition.stops.find(stop => stop.sourceId === 'strap').registrationId);
  feed(current(102), 'CAD', 102, 8);
  assert.equal(home.at(-1).homeSessionId, returned.homeSessionId);
  assert.equal(current(103), unrelated);
  feed(unrelated, 'CAD', 103, 9);
  assert.equal(home.length, 6);
  assert.equal(home.at(-1).homeSessionId, undefined);
});
