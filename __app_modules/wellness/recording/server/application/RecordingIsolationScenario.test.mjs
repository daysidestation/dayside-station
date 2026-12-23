import { createHash } from 'node:crypto';
import { cpSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { EventBusImpl } from '#system/eventbus/index.mjs';
import { DeviceEventRouter } from '../../../fitness/browser/hooks/fitness/DeviceEventRouter.js';
import { createDataPathHealth, createFitnessDataBroadcaster } from '../../../fitness/services/fitness-controller/src/dataPathHealth.mjs';
import { createFitnessReceiverControl, createReceiverAcquisitionClient } from '../../../fitness/services/fitness-controller/src/receiverControl.mjs';
import { publishRecordingEquipment, publishRecordingPrograms, publishRecordingReceiverTopology, sanitizeSensorEvent } from '../composition.mjs';
import { createRecordingRuntime, provisionRecordingRuntime } from '../composition-runtime.mjs';
import { runSyntheticRecordingScenario } from './RecordingIsolationScenario.mjs';

const source = {
  strap: { deviceId: 191, kind: 'heart-rate', profile: 'HR', values: { bpm: 142 }, data: { ComputedHeartRate: 142 } },
  bike: { deviceId: 192, kind: 'cadence', profile: 'CAD', values: { rpm: 87 }, data: { CalculatedCadence: 87 } },
  ordinary: { deviceId: 193, kind: 'cadence', profile: 'CAD', values: { rpm: 79 }, data: { CalculatedCadence: 79 } },
};
const routes = [
  { id: 'strap', kind: 'heart-rate', receiverIds: ['fixture-r1', 'fixture-r3'] },
  { id: 'bike', kind: 'cadence', receiverIds: ['fixture-r2'] },
];
const receiverIds = ['fixture-r1', 'fixture-r2', 'fixture-r3'];
const selection = { roomId: 'fixture-room', programId: 'starter-bike-easy-ride', controllerId: 'fixture-controller',
  screenId: 'fixture-display', sourceIds: routes.map(({ id }) => id), receiverIds };

function fileDigest(roots) {
  const hash = createHash('sha256');
  for (const root of roots) {
    for (const relative of readdirSync(root, { recursive: true }).sort()) {
      const filename = path.join(root, relative);
      if (lstatSync(filename).isFile()) hash.update(relative + '\0').update(readFileSync(filename)).update('\0');
    }
  }
  return hash.digest('hex');
}

function homeStation(roots) {
  const bus = new EventBusImpl();
  const router = new DeviceEventRouter();
  const selected = [];
  const diagnostics = [];
  const sinks = { history: [], credits: [], uploads: [] };
  for (const entries of Object.values(sinks)) {
    bus.subscribe('routed-fitness', device => entries.push(device));
  }
  let unrelated = 0;
  router.setDeviceManager({ updateDevice: (id, profile, data) => ({ id: Number(id), profile, data }) });
  bus.subscribe('fitness', frame => {
    const { device } = router.route(frame);
    if (!device) return;
    const isSelected = [source.strap.deviceId, source.bike.deviceId].includes(device.id);
    if (device.id === source.ordinary.deviceId) unrelated += 1;
    if (isSelected) selected.push(frame);
    bus.publish('routed-fitness', { isSelected, homeSessionId: frame.homeSessionId });
  });
  return {
    mode: 'synthetic', instanceId: 'fixture-home',
    counts: () => ({ selected: selected.length, unrelated }),
    sideEffects: () => Object.fromEntries(Object.entries(sinks).map(([name, entries]) => [name, {
      selected: entries.filter(entry => entry.isSelected).length,
      unrelated: entries.filter(entry => !entry.isSelected).length,
    }])),
    inspectArtifacts: () => JSON.stringify([fileDigest(Object.values(roots)), diagnostics]),
    attachReceiver(receiver) {
      return createFitnessDataBroadcaster({
        health: createDataPathHealth({ bootId: 'fixture-boot' }), openState: 1, homeAdmission: receiver.homeAdmission,
        logEvent: (...fields) => diagnostics.push(fields),
        getSocket: () => ({ readyState: 1, send(frame, done) { bus.publish('fitness', JSON.parse(frame)); done(); } }),
      });
    },
    hasFreshSession(homeSessionId, offset) {
      const frames = selected.slice(offset);
      return typeof homeSessionId === 'string' && frames.length === 2 && frames.every(frame => frame.homeSessionId === homeSessionId)
        && new Set(frames.map(frame => frame.deviceId)).size === 2;
    },
  };
}

function postSample(root, proof) {
  const body = JSON.stringify(proof);
  return new Promise((resolve, reject) => {
    const req = request({ socketPath: path.join(root, 'samples.sock'), method: 'POST', agent: false, signal: AbortSignal.timeout(3_000),
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } }, response => {
      response.resume();
      resolve(response.statusCode === 204);
    });
    req.on('error', reject);
    req.end(body);
  });
}

/** A disposable showcase: one saved ride and a working copy per generation. */
function showcaseStation(base) {
  const saved = path.join(base, 'saved');
  const working = path.join(base, 'working');
  mkdirSync(saved, { recursive: true });
  writeFileSync(path.join(saved, 'ride.json'), JSON.stringify({
    participant: 'popeye', workout: { id: selection.programId, minutes: 20 }, weeklyGoal: { completed: 2, target: 3 },
  }));
  let current;
  return {
    root: base,
    restore(generation) {
      current = path.join(working, generation);
      cpSync(saved, current, { recursive: true });
    },
    read: () => JSON.parse(readFileSync(path.join(current, 'ride.json'), 'utf8')),
    digest: () => fileDigest([saved, current]),
  };
}

async function fixture(onDispose) {
  vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected external fixture request'));
  const base = realpathSync(mkdtempSync('/tmp/ri-'));
  const root = path.join(base, 'control');
  mkdirSync(root, { mode: 0o700 });
  const receivers = [];
  let listener;
  onDispose(async () => {
    try { await Promise.all([listener?.close(), ...receivers.map(receiver => receiver.close())]); }
    finally { rmSync(base, { force: true, recursive: true }); }
  });
  const homeRoot = path.join(base, 'home');
  mkdirSync(homeRoot);
  writeFileSync(path.join(homeRoot, 'ordinary-workout.json'), '{"fixture":true}');
  const recording = { mode: 'synthetic', root, participantId: 'popeye' };
  provisionRecordingRuntime(recording, { instanceId: 'fixture-station', generation: 'fixture-generation' });
  await publishRecordingPrograms(root, Buffer.from(JSON.stringify({ version: 1, programs: [
    { id: selection.programId, title: 'Synthetic bike ride', durationSeconds: 1200, approved: true },
  ] })));
  const operator = { authenticated: true, admin: true };
  const showcase = showcaseStation(path.join(base, 'showcase'));
  let scope = createRecordingRuntime({ recording }).openOperatorScope(operator);
  showcase.restore(scope.generation);
  const restoreShowcase = async () => {
    const result = await live.advanceGeneration(scope);
    showcase.restore(result.generation);
    scope = live.openOperatorScope(operator);
    return result;
  };
  const room = { id: selection.roomId, healthy: true, activeHomeWorkoutIds: [],
    controller: { id: selection.controllerId, bootId: 'fixture-boot', paired: true },
    screen: { id: selection.screenId, confirmed: true, instanceId: scope.instanceId, generation: scope.generation },
    receiverIds, sources: routes };
  await publishRecordingEquipment(root, Buffer.from(JSON.stringify({ version: 1, mode: 'synthetic', rooms: [room] })));
  const client = createReceiverAcquisitionClient(root);
  const key = name => 'ant:device:' + source[name].deviceId;
  await publishRecordingReceiverTopology(root, Buffer.from(JSON.stringify({ version: 1,
    collectors: { left: { [key('strap')]: 'fixture-r1', [key('bike')]: 'fixture-r2', [key('ordinary')]: 'fixture-r4' },
      right: { [key('strap')]: 'fixture-r3' } },
    sources: Object.fromEntries(Object.entries(source).map(([id, { deviceId }]) => [id, [{ transport: 'ant', deviceId }]])),
  })), client);
  let beforeStop;
  let rejectExtraStop = false;
  let time = 100_000;
  const now = () => time;
  const openRuntime = () => createRecordingRuntime({ recording, now, receiverPort: {
    ...client,
    async stopHomeDelivery(...args) {
      await beforeStop?.();
      const ack = await client.stopHomeDelivery(...args);
      if (rejectExtraStop && ack.receiverId === 'fixture-r3') {
        rejectExtraStop = false;
        return { ...ack, stopped: false };
      }
      return ack;
    },
  } });
  const live = openRuntime();
  listener = await live.listenRecordingSamples();
  const home = homeStation({ data: homeRoot });
  let lastProof;
  let counter = 0;
  const aliases = new Map();
  async function deliverSample(sample) {
    const accepted = await postSample(root, sample);
    if (accepted) {
      lastProof = sample;
      aliases.set(sample.event.kind, sample.event);
    }
    return accepted;
  }

  function collector(id) {
    let delivery;
    let pending;
    let hold;
    let capture;
    const receiver = createFitnessReceiverControl({ root, collectorId: id, now, recordingSamples: {
      project: sanitizeSensorEvent,
      accept(event, proof, sourceId) {
        const sample = { ...proof, event };
        if (hold) { pending = { sample, sourceId }; return; }
        if (capture) { delivery = sample; return; }
        delivery = deliverSample(sample);
        return delivery;
      },
      discardPending({ grantId, sourceId, receiverId }) {
        if (pending?.sample.grantId !== grantId || pending.sourceId !== sourceId || pending.sample.receiverId !== receiverId) return 0;
        pending = undefined;
        return 1;
      },
    } });
    receivers.push(receiver);
    const broadcast = home.attachReceiver(receiver);
    return { receiver, register(name) {
      const { deviceId, kind, profile, data, values } = source[name];
      let input;
      const registration = receiver.registerReceiver({ transport: 'ant', key: key(name), sensorKind: kind, canRenew: () => true,
        acquireHomeInput(_sourceKey, authority) {
          input = authority;
          return () => { if (input === authority) input = undefined; };
        },
      });
      function emit(acquisition, { keepPending = false, captureProjection = false } = {}) {
        const origin = { transport: 'ant', deviceId, receiverRegistration: registration, acquisition };
        delivery = undefined;
        hold = keepPending;
        capture = captureProjection;
        if (receiver.homeAdmission(origin)) {
          broadcast({ topic: 'fitness', type: 'ant', deviceId, profile, data }, origin);
        } else {
          receiver.projectRecordingSample(registration, origin, () => ({ kind, values: { ...values, fixtureExtra: 17 },
            measuredAt: now(), counter, fixtureSource: name }));
        }
        hold = false;
        capture = false;
        return delivery ?? false;
      }
      return {
        send: options => emit(input, options),
        captureHomeInput() {
          const authority = input;
          if (!authority) throw new Error('Previous synthetic acquisition authority unavailable');
          return () => emit(authority);
        },
      };
    } };
  }
  const left = collector('left');
  const right = collector('right');
  const strap = left.register('strap');
  const bike = left.register('bike');
  const ordinary = left.register('ordinary');
  const extra = right.register('strap');
  await Promise.all(receivers.map(receiver => receiver.listen()));

  function advanceSample() {
    time += 100;
    counter += 1;
  }

  async function probeSample(device, alter) {
    advanceSample();
    const sample = device.send({ captureProjection: true });
    if (!sample?.event) throw new Error('Synthetic receiver did not project probe');
    const rejected = (await deliverSample(alter(sample))) === false;
    const controlAccepted = await deliverSample(sample);
    return { rejected, controlAccepted };
  }

  return { mode: 'synthetic', home, demo: {
    scope, mode: 'synthetic', runtime: live, openRuntime, restoreShowcase,
    async restartRuntime() {
      await listener.close();
      listener = undefined;
      const next = openRuntime();
      listener = await next.listenRecordingSamples();
      return next;
    },
    reviewPresentation: selection => live.reviewPresentation(scope, selection),
    inspectArtifacts: showcase.digest,
    async readShowcase() {
      const ride = showcase.read();
      return { participant: ride.participant, verified: ride.workout.id === selection.programId && ride.weeklyGoal.completed === 2,
        fingerprint: JSON.stringify(ride) };
    },
  }, equipment: {
    mode: 'synthetic', selection, extraReceiverId: 'fixture-r3', expectedMetrics: { ...source.strap.values, ...source.bike.values },
    observeStops(callback) { beforeStop = callback; return () => { beforeStop = undefined; }; },
    rejectNextExtraStop() { rejectExtraStop = true; },
    async sendSelected() {
      advanceSample();
      const results = [await strap.send(), await bike.send(), await extra.send()];
      return results.filter(Boolean).length;
    },
    sendUnrelated: () => ordinary.send(),
    async holdSelectedSample() { advanceSample(); await strap.send({ keepPending: true }); },
    probeWrongTarget: () => probeSample(strap, sample => ({ ...sample, instanceId: home.instanceId })),
    probeStaleSample: () => probeSample(bike, sample => ({ ...sample, event: { ...sample.event, measuredAt: now() - 4_001 } })),
    replayLastSample: () => postSample(root, lastProof),
    capturePreviousHomeInputs() {
      const replays = [strap, bike, extra].map(device => device.captureHomeInput());
      return async () => {
        for (const replay of replays) await replay();
        return replays.length;
      };
    },
    projectionIsRedacted(grant) {
      return aliases.size === 2 && [...aliases.values()].every(event =>
        Object.keys(event).sort().join(',') === 'alias,generation,kind,measuredAt,takeId,values'
        && grant.sources.some(source => source.kind === event.kind && source.alias === event.alias)
        && event.alias.startsWith('sensor-') && Object.keys(event.values).length === 1);
    },
    async verifyFreshHomeInput(homeSessionId) {
      const offset = home.counts().selected;
      await strap.send();
      await bike.send();
      return home.hasFreshSession(homeSessionId, offset);
    },
  } };
}

let dispose;
afterEach(async () => {
  try { await dispose?.(); }
  finally {
    dispose = undefined;
    vi.restoreAllMocks();
  }
});

it('keeps synthetic selected readings in Popeye take only', { timeout: 120_000 }, async () => {
  const scenario = await fixture(cleanup => { dispose = cleanup; });
  const proof = await runSyntheticRecordingScenario(scenario);
  const { evaluateRehearsalGate } = await import('./recordingRehearsalGate.mjs');
  const operatorChecks = {
    'receiver-inventory': true, 'home-idle': true, 'device-confirmation': true,
    'screen-check': true, 'visible-readings': true, 'abort-plan': true, 'handback-plan': true,
  };
  expect(evaluateRehearsalGate({ proof, operatorChecks })).toEqual({ ready: true, missing: [] });
  expect(evaluateRehearsalGate({ proof }).missing).toEqual(Object.keys(operatorChecks));
  for (const key of Object.keys(operatorChecks)) {
    expect(evaluateRehearsalGate({ proof, operatorChecks: { ...operatorChecks, [key]: 'yes' } }))
      .toEqual({ ready: false, missing: [key] });
  }
  for (const change of [{ homeAfter: 1 }, { redacted: false }, { samples: [] },
    { assertions: { ...proof.assertions, restartFailedClosed: false } }]) {
    expect(evaluateRehearsalGate({ proof: { ...proof, ...change }, operatorChecks }))
      .toEqual({ ready: false, missing: ['synthetic-proof'] });
  }
  expect(proof.assertions).toMatchObject({
    wrongTargetRejected: true, staleEventRejected: true, sampleProbeControlsAccepted: true,
    previousHomeInputRejected: true, homeSinksIsolated: true, freshHomeSinksObserved: true,
  });
  const homeSink = { selectedBefore: 0, selectedAfter: 0, unrelated: 2, fresh: 2 };
  expect(proof).toEqual({ assertions: expect.any(Object), homeBefore: 0, homeAfter: 0,
    demoTake: { participant: 'popeye', readings: 2 }, redacted: true, fixtures: ['fixture-1', 'fixture-2'],
    counts: { receivers: 3, sourceStops: 3, unrelated: 2, discarded: 1, previousHomeInputs: 3,
      homeSinks: { history: homeSink, credits: homeSink, uploads: homeSink },
    },
  });
  expect(Object.entries(proof.assertions).filter(([, passed]) => passed !== true)).toEqual([]);
  expect(Object.keys(proof.assertions)).toHaveLength(30);
  expect(globalThis.fetch).not.toHaveBeenCalled();
  if (process.env.DAYLIGHT_RECORDING_ISOLATION_PROOF === '1') {
    process.stdout.write(JSON.stringify(proof) + '\n');
  }
});

it('requires independently scoped synthetic stations before running the scenario', async () => {
  await expect(runSyntheticRecordingScenario()).rejects.toThrow('Independent synthetic recording stations required');
  await expect(runSyntheticRecordingScenario({ mode: 'synthetic', home: { mode: 'synthetic', instanceId: 'fixture' },
    demo: { mode: 'synthetic', scope: { instanceId: 'fixture' } }, equipment: { mode: 'synthetic' },
  })).rejects.toThrow('Independent synthetic recording stations required');
});
