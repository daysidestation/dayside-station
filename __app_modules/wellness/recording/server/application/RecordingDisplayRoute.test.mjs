import { describe, expect, it } from 'vitest';
import { authorizeRecordingControl, createRecordingDisplayRoute } from './RecordingDisplayRoute.mjs';

const grant = {
  instanceId: 'demo', generation: 'g4', takeId: 'take-1', participantId: 'popeye',
  state: 'recording', expiresAt: Date.now() + 60_000, screenId: 'garage-demo',
};

describe('recording screen controls', () => {
  it('allows playback only on the bound screen and denies home control', () => {
    expect(authorizeRecordingControl({ grant, screenId: 'garage-demo', action: 'play', clientGeneration: 'g4' }))
      .toMatchObject({ allowed: true });
    expect(authorizeRecordingControl({ grant, screenId: 'home-tv', action: 'admin', clientGeneration: 'g4' }))
      .toMatchObject({ allowed: false });
    expect(authorizeRecordingControl({ grant, screenId: 'home-tv', action: 'play', clientGeneration: 'g4' }))
      .toMatchObject({ allowed: false });
  });

  it('rejects a queued command after the grant generation changes', () => {
    expect(authorizeRecordingControl({
      grant: { ...grant, generation: 'g5' }, screenId: 'garage-demo', action: 'play', clientGeneration: 'g4',
    })).toMatchObject({ allowed: false });
  });

  it('requires an explicit browser generation and a demo grant instance', () => {
    expect(authorizeRecordingControl({
      grant: { ...grant, generation: undefined }, screenId: 'garage-demo', action: 'play',
    })).toMatchObject({ allowed: false });
    expect(authorizeRecordingControl({
      grant: { ...grant, instanceId: undefined }, screenId: 'garage-demo', action: 'play', clientGeneration: 'g4',
    })).toMatchObject({ allowed: false });
  });

  it.each(['admin', 'pair', 'automation', 'camera', 'microphone', 'fingerprint', 'cast', 'midi', 'game'])(
    'rejects %s even on the recording screen', action => {
      expect(authorizeRecordingControl({ grant, screenId: 'garage-demo', action, clientGeneration: 'g4' }))
        .toMatchObject({ allowed: false });
    },
  );

  it.each([{ state: 'armed' }, { expiresAt: 0 }, { participantId: 'another-person' }])(
    'rejects inactive grants %o', override => {
      expect(authorizeRecordingControl({
        grant: { ...grant, ...override }, screenId: 'garage-demo', action: 'play', clientGeneration: 'g4',
      })).toMatchObject({ allowed: false });
    },
  );
});

function displayHarness() {
  let time = 10_000;
  let current = { ...grant, state: 'armed', expiresAt: 60_000, controllerId: 'controller-1', acquisition: { status: 'acquired' } };
  let token = 0;
  const scope = { instanceId: current.instanceId, generation: current.generation };
  const ref = { generation: current.generation, takeId: current.takeId };
  const display = createRecordingDisplayRoute({
    now: () => time,
    createToken: () => 'token-' + ++token,
    withGrant(_scope, _ref, operation) {
      const assertActive = () => {
        if (time >= current.expiresAt) throw new Error('Expired grant');
      };
      assertActive();
      return operation(current, { assertActive });
    },
    withReadiness(_scope, _grant, _assertActive, operation) {
      return operation(() => ({
        healthy: true, screenConfirmed: true, homeWorkoutActive: false, programApproved: true,
        program: { title: 'Fixture ride', durationSeconds: 1200 },
      }));
    },
    startRecording(_scope, _ref, receipt) {
      return display.withConfirmedDisplay(scope, current, receipt, () => {}, () => {
        current = { ...current, state: 'recording' };
        return current;
      });
    },
    readMetrics: () => ({ bpm: 150, rpm: 90 }),
  });
  const ops = display.operations;
  const identity = { ...ref, instanceId: current.instanceId, screenId: current.screenId };
  return {
    ops, identity, advance: elapsed => { time += elapsed; },
    replaceGrant: changes => { current = { ...current, ...changes }; },
    async connect() {
      const { displayToken, controllerToken } = await ops.bindRecordingDisplay(scope, {
        ...ref, screenId: current.screenId, controllerId: current.controllerId,
      });
      const { sessionToken } = await ops.attachRecordingDisplay(displayToken, {
        instanceId: current.instanceId, screenId: current.screenId,
      });
      return {
        read: () => ops.readRecordingDisplay(sessionToken, identity),
        submit: (action, sequence) => ops.submitRecordingControl(controllerToken, {
          ...identity, controllerId: current.controllerId, action, sequence,
        }),
        activate: () => ops.startBoundRecording(scope, ref),
        detach: () => ops.detachRecordingDisplay(sessionToken, identity),
      };
    },
  };
}

it('exposes liveness only for the attached recording identity', async () => {
  const harness = displayHarness();
  const { ops } = harness;
  const identity = { ...harness.identity, participantId: 'popeye' };
  const attached = await harness.connect();
  expect(ops.isRecordingDisplayAttached(identity)).toBe(false);
  await attached.activate();
  expect(ops.isRecordingDisplayAttached(identity)).toBe(true);
  expect(ops.isRecordingDisplayAttached({ ...identity, generation: 'g5' })).toBe(false);
  expect(ops.isRecordingDisplayAttached({ ...identity, participantId: 'other' })).toBe(false);
  expect(displayHarness().ops.isRecordingDisplayAttached(identity)).toBe(false);
  attached.detach();
  expect(ops.isRecordingDisplayAttached(identity)).toBe(false);
});

it('drops a missed display heartbeat and rejects pending controller input', async () => {
  const harness = displayHarness();
  const attached = await harness.connect();
  await attached.activate();
  expect(await attached.submit('play', 1)).toEqual({ accepted: true });
  harness.advance(4001);
  expect(harness.ops.isRecordingDisplayAttached({ ...harness.identity, participantId: 'popeye' })).toBe(false);
  await expect(attached.submit('pause', 2)).rejects.toThrow('Recording grant unavailable');
  expect(() => attached.read()).toThrow('Recording grant unavailable');
});

it('rejects display and controller credentials after their generation is replaced', async () => {
  const harness = displayHarness();
  const attached = await harness.connect();
  await attached.activate();
  harness.replaceGrant({ generation: 'g5' });
  await expect(attached.submit('play', 1)).rejects.toThrow('Recording grant unavailable');
  expect(() => attached.read()).toThrow('Recording grant unavailable');
});

it('cannot replace an attached session with an empty enrollment secret', async () => {
  const harness = displayHarness();
  await harness.connect();
  const { instanceId, screenId } = harness.identity;
  expect(() => harness.ops.attachRecordingDisplay(null, { instanceId, screenId }))
    .toThrow('Recording grant unavailable');
});

it('rejects an armed display rebind after the attached display misses its heartbeat', async () => {
  const harness = displayHarness();
  await harness.connect();
  harness.advance(4_001);
  await expect(harness.connect()).rejects.toMatchObject({ code: 'DISPLAY_HEARTBEAT_LOST' });
});
