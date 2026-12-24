import { denyRecording, isRecordingId } from './RecordingGrantStore.mjs';

const playbackActions = new Set(['play', 'pause', 'restart']);
const displayLeaseMs = 4_000;
const takeFields = ['instanceId', 'generation', 'takeId'];
const identityFields = [...takeFields, 'screenId'];
const controllerFields = [...identityFields, 'controllerId'];
const unavailable = () => denyRecording('DISPLAY_UNAVAILABLE');
const rejected = () => denyRecording('DISPLAY_REQUEST_DENIED');

function exactFields(value, fields) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === fields.length && fields.every(key => Object.hasOwn(value, key));
}

function sameIdentity(left, right, fields = identityFields) {
  return left && right && fields.every(key => left[key] === right[key]);
}

export function authorizeRecordingControl({ grant, screenId, action, clientGeneration } = {}, now = Date.now()) {
  if (grant?.state !== 'recording' || !isRecordingId(grant.participantId)
    || !Number.isSafeInteger(grant.expiresAt) || grant.expiresAt <= now) {
    return { allowed: false, reason: 'inactive-take' };
  }
  if (!isRecordingId(screenId) || screenId !== grant.screenId
    || typeof grant.instanceId !== 'string' || !grant.instanceId
    || typeof clientGeneration !== 'string' || !clientGeneration || clientGeneration !== grant.generation) {
    return { allowed: false, reason: 'wrong-display' };
  }
  if (!playbackActions.has(action)) return { allowed: false, reason: 'unsupported-action' };
  return { allowed: true, reason: 'allowed' };
}

function playbackPosition({ program, playback }, time) {
  const elapsed = playback.startedAt === null ? 0 : Math.max(0, time - playback.startedAt);
  return Math.min(program.durationSeconds * 1000, playback.elapsedMs + elapsed);
}

function playbackState(entry, time) {
  const elapsedMs = playbackPosition(entry, time);
  const ended = elapsedMs === entry.program.durationSeconds * 1000;
  return { program: entry.program, elapsedMs, playback: ended ? 'complete' : entry.playback.startedAt === null ? 'paused' : 'playing' };
}

function recordingMetrics(readMetrics, grant) {
  const { instanceId, generation, takeId, participantId } = grant;
  const { bpm, rpm } = readMetrics?.({ instanceId, generation, takeId, participantId }) ?? {};
  return {
    bpm: Number.isInteger(bpm) && bpm >= 50 && bpm <= 230 ? bpm : null,
    rpm: Number.isFinite(rpm) && rpm >= 0 && rpm <= 999 ? Math.round(rpm) : null,
  };
}

export function createRecordingDisplayRoute({ withGrant, withReadiness, startRecording, createToken, createCode = createToken, readMetrics, onClose, onDisconnect, now }) {
  // One current assignment per private runtime. Nothing from this route is
  // published to the ordinary device, browser storage, or casting channels.
  let binding;
  let disconnected;

  function close(entry) {
    if (binding === entry) {
      binding = undefined;
      onClose?.();
    }
  }

  function neutralize(grant) {
    if (sameIdentity(binding, grant, takeFields)) close(binding);
    if (sameIdentity(disconnected, grant, takeFields)) disconnected = undefined;
  }

  async function disconnect(entry, time) {
    if (binding === entry) {
      disconnected = entry;
      close(entry);
    }
    if (disconnected !== entry) return;
    await onDisconnect?.(entry.grantId, time);
    if (disconnected === entry) disconnected = undefined;
  }

  function expireDisplay(time) {
    if (binding?.sessionToken && binding.deadline <= time) return disconnect(binding, time);
    if (disconnected) return disconnect(disconnected, time);
  }

  function assertAvailable(grant, assertActive, readCurrent, options) {
    assertActive();
    const observation = readCurrent(options);
    if (observation.healthy !== true || observation.screenConfirmed !== true
      || observation.homeWorkoutActive !== false || observation.programApproved !== true
      || grant.acquisition?.status !== 'acquired' || !['armed', 'recording'].includes(grant.state)) unavailable();
    assertActive();
    return observation;
  }

  function assertBinding(entry, grant, requireAttached) {
    if (binding !== entry) rejected();
    if (!sameIdentity(entry, grant, controllerFields) || Boolean(entry.started) !== (grant.state === 'recording')) unavailable();
    if (requireAttached && !entry.sessionToken) rejected();
    if (requireAttached && entry.deadline <= now()) denyRecording('DISPLAY_HEARTBEAT_LOST');
  }

  async function withCurrent(entry, requireAttached, operation) {
    try {
      return await withGrant(entry.scope, entry.ref, (grant, { assertActive }) =>
        withReadiness(entry.scope, grant, assertActive, readCurrent => {
          assertBinding(entry, grant, requireAttached);
          assertAvailable(grant, assertActive, readCurrent);
          assertBinding(entry, grant, requireAttached);
          return operation(grant, assertActive);
        }));
    } catch (error) {
      if (error.code !== 'DISPLAY_REQUEST_DENIED') await disconnect(entry, now()).catch(() => {});
      throw error;
    }
  }

  async function bindRecordingDisplay(scope, request) {
    const { generation, takeId, screenId, controllerId } = request ?? {};
    if (!exactFields(request, ['generation', 'takeId', 'screenId', 'controllerId'])) rejected();
    const ref = { generation, takeId };
    let entry;
    try {
      return await withGrant(scope, ref, (grant, { assertActive }) => {
        if (grant.state !== 'armed' || screenId !== grant.screenId || controllerId !== grant.controllerId
          || sameIdentity(disconnected, grant, takeFields)) rejected();
        if (sameIdentity(binding, grant, takeFields) && binding.sessionToken && binding.deadline <= now()) {
          denyRecording('DISPLAY_HEARTBEAT_LOST');
        }
        return withReadiness(scope, grant, assertActive, readCurrent => {
          const { program } = assertAvailable(grant, assertActive, readCurrent, { includeProgram: true });
          if (!program) unavailable();
          entry = {
            instanceId: grant.instanceId, participantId: grant.participantId, generation, takeId, screenId, controllerId, scope, ref, program,
            grantId: grant.id ?? grant.acquisition.grantId,
            displayToken: createCode(), controllerToken: createToken(), sessionToken: null, deadline: 0, sequence: 0,
            playback: { elapsedMs: 0, startedAt: null },
          };
          binding = entry;
          return { displayToken: entry.displayToken, controllerToken: entry.controllerToken };
        });
      });
    } catch (error) {
      if (entry) close(entry);
      throw error;
    }
  }

  function attachRecordingDisplay(token, request) {
    const entry = binding;
    const fields = ['instanceId', 'screenId'];
    if (!entry?.displayToken || token !== entry.displayToken || !exactFields(request, fields) || !sameIdentity(entry, request, fields)) rejected();
    return withCurrent(entry, false, grant => {
      if (grant.state !== 'armed' || token !== entry.displayToken) rejected();
      entry.displayToken = null;
      entry.sessionToken = createToken();
      entry.deadline = now() + displayLeaseMs;
      return {
        sessionToken: entry.sessionToken, instanceId: entry.instanceId, generation: entry.generation, takeId: entry.takeId, screenId: entry.screenId,
      };
    });
  }

  function displaySession(token, request) {
    const entry = binding;
    if (!entry?.sessionToken || token !== entry.sessionToken || !exactFields(request, identityFields) || !sameIdentity(entry, request)) rejected();
    return entry;
  }

  function readRecordingDisplay(token, request) {
    const entry = displaySession(token, request);
    return withCurrent(entry, true, (grant, assertActive) => {
      const time = now();
      const state = { generation: grant.generation, validForMs: Math.min(displayLeaseMs, grant.expiresAt - time) };
      if (grant.state === 'recording') {
        Object.assign(state, playbackState(entry, time));
        state.metrics = recordingMetrics(readMetrics, grant);
      }
      assertActive();
      entry.deadline = time + displayLeaseMs;
      entry.expiresAt = grant.expiresAt;
      return state;
    });
  }

  /** What the operator may know of the assigned screen. It names no token. */
  function describeDisplay(grant) {
    if (!sameIdentity(binding, grant, takeFields)) return { screen: 'unassigned' };
    const time = now();
    const screen = !binding.sessionToken ? 'waiting' : binding.deadline > time ? 'connected' : 'lost';
    return { screen, ...(grant.state === 'recording' && playbackState(binding, time)) };
  }

  async function detachRecordingDisplay(token, request) {
    const entry = displaySession(token, request);
    await disconnect(entry, now());
    return { connected: false };
  }

  function submitRecordingControl(token, request) {
    const entry = binding;
    if (!entry || token !== entry.controllerToken || !exactFields(request, [...controllerFields, 'action', 'sequence'])
      || !sameIdentity(entry, request, controllerFields) || !Number.isSafeInteger(request.sequence)
      || !playbackActions.has(request.action)) rejected();
    const { screenId, generation: clientGeneration, action, sequence } = request;
    return withCurrent(entry, true, grant => {
      const time = now();
      if (sequence <= entry.sequence || !authorizeRecordingControl({ grant, screenId, action, clientGeneration }, time).allowed) rejected();
      const elapsedMs = playbackPosition(entry, time);
      const startedAt = entry.playback.startedAt;
      if (action === 'play') entry.playback = { elapsedMs, startedAt: time };
      if (action === 'pause') entry.playback = { elapsedMs, startedAt: null };
      if (action === 'restart') entry.playback = { elapsedMs: 0, startedAt: startedAt === null ? null : time };
      entry.sequence = sequence;
      return { accepted: true };
    });
  }

  async function withConfirmedDisplay(scope, grant, receipt, assertActive, start) {
    if (!receipt || receipt !== binding) unavailable();
    try {
      return await withReadiness(scope, grant, assertActive, readCurrent => {
        assertBinding(receipt, grant, true);
        assertAvailable(grant, assertActive, readCurrent);
        assertBinding(receipt, grant, true);
        const started = start(receipt.program.title);
        receipt.started = true;
        receipt.expiresAt = started.expiresAt;
        return started;
      });
    } catch (error) {
      if (error.code !== 'DISPLAY_REQUEST_DENIED' && binding === receipt) {
        disconnected = receipt;
        close(receipt);
      }
      throw error;
    }
  }

  function isRecordingDisplayAttached(identity) {
    const time = now();
    return Boolean(binding?.started && binding.deadline > time && binding.expiresAt > time
      && identity?.participantId === binding.participantId && sameIdentity(binding, identity, takeFields));
  }

  function assertRenewableDisplay(grant) {
    const attached = sameIdentity(binding, grant, takeFields) && binding.sessionToken;
    if (sameIdentity(disconnected, grant, takeFields) || (attached && binding.deadline <= now())
      || (grant.state === 'recording' && !isRecordingDisplayAttached(grant))) denyRecording('DISPLAY_HEARTBEAT_LOST');
  }

  function withRecordingSampleDisplay(identity, operation) {
    if (!isRecordingDisplayAttached(identity)) return false;
    return withCurrent(binding, true, operation);
  }

  return {
    withConfirmedDisplay, neutralize, expireDisplay, assertRenewableDisplay, describeDisplay,
    refreshLease(grant) {
      if (sameIdentity(binding, grant, takeFields)) binding.expiresAt = grant.expiresAt;
    },
    withRecordingSampleDisplay,
    operations: {
      bindRecordingDisplay, attachRecordingDisplay, readRecordingDisplay, detachRecordingDisplay,
      submitRecordingControl, isRecordingDisplayAttached,
      startBoundRecording: (scope, ref) => startRecording(scope, ref, binding),
    },
  };
}
