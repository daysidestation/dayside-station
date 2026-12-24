import { uuid } from '#system/utils/id.mjs';
import { denyRecording, isRecordingId, matchesRecordingIds, validRecordingIds, validRecordingRoutes } from './RecordingGrantStore.mjs';
import { createRecordingHandbackService } from './RecordingHandbackService.mjs';
import { createRecordingRecoveryService } from './RecordingRecoveryService.mjs';
import { createRecordingFanout } from './RecordingFanout.mjs';
import { createRecordingDisplayRoute } from './RecordingDisplayRoute.mjs';
import { createSourceAcquisitionService, verifyCurrentReceiverRegistrations, verifySourceAcquisition } from './SourceAcquisitionService.mjs';
import { createTakeSensorAliases } from './TakeSensorAliases.mjs';
import { createRecordingWorkout } from './RecordingWorkout.mjs';

const selectionFields = new Set([
  'action', 'generation', 'takeId', 'roomId', 'programId', 'participantId', 'controllerId', 'screenId', 'sourceIds', 'receiverIds',
  'presentationConfirmation',
]);

function verifySelection(selection) {
  if (!selection || Object.keys(selection).some(key => !selectionFields.has(key))
    || selection.action !== 'reserve-recording'
    || ![selection.participantId, selection.takeId, selection.roomId, selection.programId, selection.controllerId, selection.screenId].every(isRecordingId)
    || !validRecordingIds(selection.sourceIds) || !validRecordingIds(selection.receiverIds)) {
    denyRecording('INVALID_RECORDING_SELECTION');
  }
}

function selectedRoutes(selection, observation) {
  if (observation?.healthy !== true || observation.participantId !== selection.participantId) denyRecording('TARGET_UNHEALTHY');
  if (Object.hasOwn(selection, 'state') && selection.controllerBootId !== observation.controllerBootId) {
    denyRecording('CONTROLLER_REBOOT');
  }
  if (observation.programApproved !== true) denyRecording('PROGRAM_UNAPPROVED');
  if (observation.screenConfirmed !== true) denyRecording('SCREEN_UNCONFIRMED');
  if (observation.homeWorkoutActive !== false) denyRecording('HOME_WORKOUT_ACTIVE');
  const { routes } = observation;
  if (!validRecordingRoutes({ ...selection, routes })) denyRecording('INCOMPLETE_MAPPING');
  return routes.map(({ sourceId, receiverIds, kind }) =>
    ({ sourceId, receiverIds: [...receiverIds], ...(kind !== undefined && { kind }) }));
}

const interruptionReasons = new Map([
  ['LEASE_EXPIRED', 'expired'],
  ['ACQUISITION_BLOCKED', 'acquisition-failed'],
  ['RECORDING_ROUTE_LOST', 'route-unavailable'],
  ['DISPLAY_HEARTBEAT_LOST', 'display-lost'],
  ['CONTROLLER_REBOOT', 'controller-reboot'],
  ['STALE_GENERATION', 'route-unavailable'],
  ['TAKE_UNAVAILABLE', 'route-unavailable'],
]);

const sampleProofIds = ['grantId', 'endpoint', 'receiverId', 'registrationId'];

function recordingSampleSource(grant, proof, now) {
  if (grant?.instanceId !== proof.instanceId || grant.generation !== proof.event.generation
    || grant.takeId !== proof.event.takeId || grant.participantId !== proof.participantId
    || grant.state !== 'recording' || grant.expiresAt <= now || grant.acquisition?.status !== 'acquired'
    || grant.acquisition.grantId !== proof.grantId) return null;
  const source = grant.sources?.find(({ alias }) => alias === proof.event.alias);
  if (!source || !grant.acquisition.stops.some(stop => stop.sourceId === source.sourceId
    && stop.id === proof.receiverId && stop.endpoint === proof.endpoint && stop.registrationId === proof.registrationId)) return null;
  return source;
}

export function createRecordingGrantService({
  store, workspace, withSelectionReadiness, receiverPort, verifyAcquisition, verifyDisplay, display, saveWorkout,
  scheduleSampleExpiry, now = Date.now, leaseMs = 120_000,
}) {
  const issuedReceipts = new WeakSet();
  if (!Number.isSafeInteger(leaseMs) || leaseMs <= 0) throw new Error('Invalid recording lease duration');

  function assertGeneration(scope, clientGeneration) {
    workspace.assertAuthorizedScope(scope);
    if (clientGeneration !== scope.generation) denyRecording('STALE_GENERATION');
  }

  async function checkHandbackCapability({ routes, receiverIds }) {
    const observations = [];
    const unavailable = receivers => {
      throw Object.assign(new Error('Fresh home input unavailable for the selected receivers'), {
        code: 'RECORDING_HANDBACK_INPUT_UNAVAILABLE', receivers,
      });
    };
    let blocked;
    try {
      blocked = await receiverPort.withDeadline(3_000, async signal => {
        const results = await Promise.all(routes.map(async ({ sourceId, kind, receiverIds: expected }) => {
          const found = await receiverPort.enumerateReceivers(sourceId, {
            signal, includeReturnCapability: true, expectedReceiverIds: expected, observeCurrent: check => observations.push(check),
          });
          if (found.some(receiver => receiver.exact) && !matchesRecordingIds(expected, found.map(receiver => receiver.id))) {
            return expected;
          }
          return expected.filter(receiverId => {
            const matches = found.filter(receiver => receiver.id === receiverId);
            return matches.length !== 1 || !isRecordingId(matches[0].registrationId) || matches[0].returnCapable !== true
              || matches[0].exact && matches[0].sensorKind !== kind;
          });
        }));
        signal.throwIfAborted();
        const missing = new Set(results.flat());
        return receiverIds.filter(id => missing.has(id));
      });
    } catch { unavailable(receiverIds); }
    if (blocked.length) unavailable(blocked);
    return () => {
      try { for (const check of observations) check(); }
      catch { unavailable(receiverIds); }
    };
  }

  async function beginTake(scope, selection) {
    verifySelection(selection);
    assertGeneration(scope, selection.generation);
    const { action: _action, ...fields } = structuredClone(selection);
    const requested = { ...fields, instanceId: scope.instanceId };
    const grantId = uuid();
    // Top-level callers always take the reservation lock before the workspace
    // lock. Callbacks already holding a workspace lock cannot call these operations.
    let published;
    return store.reserve(requested, persist =>
      workspace.prepareTake(scope, requested.takeId, commit =>
        withSelectionReadiness(scope, structuredClone(requested), async readCurrent => {
          const observation = readCurrent();
          const routes = selectedRoutes(requested, observation);
          const { controllerBootId } = observation;
          const capability = receiverPort && await checkHandbackCapability({ ...requested, routes });
          return commit(claim => {
            const grant = { ...requested, id: grantId, routes, state: 'preparing', expiresAt: now() + leaseMs,
              ...(controllerBootId !== undefined && { controllerBootId }) };
            const assertSelection = () => {
              capability?.();
              if (JSON.stringify(selectedRoutes(grant, readCurrent())) !== JSON.stringify(routes)) {
                denyRecording('RECORDING_READINESS_CHANGED');
              }
            };
            // The private receiver check can wait for sockets. Recheck
            // readiness inside the workspace lock before claiming the take.
            if (capability) assertSelection();
            published = persist(grant, () => {
              claim();
              assertSelection();
            });
            return published;
          });
        }), { grantId })).catch(error => {
      // A confirmed durable grant remains the outcome if guard cleanup fails.
      if (published) return published;
      throw error;
    });
  }

  async function withGrant(scope, ref, operation) {
    if (!ref || !isRecordingId(ref.takeId) || Object.keys(ref).length !== 2) denyRecording('INVALID_RECORDING_SELECTION');
    assertGeneration(scope, ref.generation);
    const { takeId, generation } = ref;
    return store.update({ instanceId: scope.instanceId, generation, takeId }, async (grant, save, assertLedger) => {
      if (grant.state === 'ended' || grant.state === 'interrupted') denyRecording('TAKE_INTERRUPTED');
      let current = grant;
      const persist = changes => { current = save(changes); return current; };
      try {
        if (grant.expiresAt <= now()) denyRecording('LEASE_EXPIRED');
        return await workspace.withGeneration(scope, generation, async ({ assertCurrent }) => {
          function assertActive() {
            const state = assertCurrent();
            if (state.takeId !== takeId || state.takeGrantId && state.takeGrantId !== (grant.id ?? grant.acquisition?.grantId)) {
              denyRecording('TAKE_UNAVAILABLE');
            }
            if (grant.expiresAt <= now()) denyRecording('LEASE_EXPIRED');
            assertLedger();
          }
          assertActive();
          return operation(grant, { persist, assertActive });
        });
      } catch (error) {
        const time = now();
        const reason = grant.expiresAt <= time ? 'expired' : interruptionReasons.get(error.code);
        if (reason) recovery.interruptGrant(current, persist, reason, time);
        throw error;
      }
    });
  }

  function change(scope, ref, operation) {
    return withGrant(scope, ref, async (grant, control) => {
      const changes = await operation(grant, control);
      control.assertActive();
      const updated = control.persist(changes);
      if (Object.hasOwn(changes, 'expiresAt')) displayRoute?.refreshLease(updated);
      return updated;
    });
  }

  function readAcquisitionReadiness(grant, readCurrent, assertActive, options) {
    assertActive();
    receiverPort.assertTopology(grant.acquisition.topologyDigest);
    const observation = readCurrent(options);
    const routes = selectedRoutes(grant, observation);
    if (grant.routes.some(route => {
      const current = routes.find(({ sourceId }) => sourceId === route.sourceId);
      return route.kind !== current.kind || !matchesRecordingIds(route.receiverIds, current.receiverIds);
    })) {
      denyRecording('RECORDING_READINESS_CHANGED');
    }
    return observation;
  }

  async function withVerifiedDisplayReadiness(scope, grant, assertActive, operation) {
    let runningOperation = false;
    try {
      if (!receiverPort || grant.acquisition?.status !== 'acquired') denyRecording('ACQUISITION_UNCONFIRMED');
      return await withSelectionReadiness(scope, grant, async readCurrent => {
        const observations = [];
        const readVerified = options => {
          try {
            const observation = readAcquisitionReadiness(grant, readCurrent, assertActive, options);
            for (const assertRegistration of observations) assertRegistration();
            return observation;
          } catch (error) {
            if (interruptionReasons.has(error.code)) throw error;
            return denyRecording('RECORDING_ROUTE_LOST');
          }
        };
        readVerified();
        if (await verifyCurrentReceiverRegistrations(grant, receiverPort, assert => observations.push(assert)) !== true) {
          denyRecording('RECORDING_ROUTE_LOST');
        }
        readVerified();
        runningOperation = true;
        return operation(readVerified);
      });
    } catch (error) {
      if (runningOperation || interruptionReasons.has(error.code)) throw error;
      return denyRecording('RECORDING_ROUTE_LOST');
    }
  }

  async function acquireRecordingSources(scope, ref) {
    return withGrant(scope, ref, async (grant, { persist, assertActive }) => {
      if (grant.state !== 'preparing' || grant.acquisition) denyRecording('INVALID_TRANSITION');
      const capability = await checkHandbackCapability(grant);
      const grantId = grant.id ?? uuid();
      const fence = { grantId, ...receiverPort.captureFence(grant) };
      const acquisition = { ...fence, status: 'blocked' };
      const fencedGrant = { ...grant, acquisition };
      const service = createSourceAcquisitionService({
        ...receiverPort,
        fenceSources() {
          capability();
          assertActive();
          persist({ acquisition });
          return grantId;
        },
        withReadiness: operation => withSelectionReadiness(scope, structuredClone(grant), operation),
        assertCurrent: readCurrent => readAcquisitionReadiness(fencedGrant, readCurrent, assertActive),
        confirmSources({ stops }) {
          const sources = createTakeSensorAliases(grant.routes, uuid);
          persist({ acquisition: { ...fence, status: 'acquired', stops }, ...(sources && { sources }) });
        },
      });
      const receipt = await service.acquireSources(grant);
      issuedReceipts.add(receipt);
      return receipt;
    });
  }

  function startRecording(scope, ref, receipt) {
    return withGrant(scope, ref, async (grant, { persist, assertActive }) => {
      if (grant.state !== 'armed') denyRecording('INVALID_TRANSITION');
      const start = title => {
        assertActive();
        const started = persist({ state: 'recording' });
        workout?.begin(started, now(), title);
        return started;
      };
      if (displayRoute) return displayRoute.withConfirmedDisplay(scope, grant, receipt, assertActive, start);
      if (await verifyDisplay?.(structuredClone(grant), receipt) !== true) denyRecording('DISPLAY_UNCONFIRMED');
      return start();
    });
  }

  // Without a save port no reading outlives the live display.
  const workout = saveWorkout && display && createRecordingWorkout();
  function clearReadings() {
    fanout?.clear();
    workout?.clear();
  }

  const fanout = display && createRecordingFanout({
    isDisplayAttached: identity => displayRoute.operations.isRecordingDisplayAttached(identity), now, scheduleSampleExpiry,
  });
  const displayRoute = display && createRecordingDisplayRoute({
    ...display, readMetrics: display.readMetrics ?? fanout.readRecordingMetrics, onClose: clearReadings,
    withGrant, withReadiness: withVerifiedDisplayReadiness, startRecording, now,
    onDisconnect: (grantId, time) => recovery.interruptTake({ grantId, reason: 'display-lost', now: time }),
  });

  const recovery = createRecordingRecoveryService({
    store, captureFence: receiverPort && (grant => receiverPort.captureFence(grant)),
    neutralize(grant) {
      if (workout?.holds() === grant.id) workout.clear();
      displayRoute?.neutralize(grant);
    },
  });

  const handback = receiverPort && createRecordingHandbackService({
    store, receiverPort, withTakeHandback: workspace.withTakeHandback, now, neutralize: grant => displayRoute?.neutralize(grant),
  });

  function currentGrant(scope) {
    workspace.assertAuthorizedScope(scope);
    return store.list().find(entry => entry.instanceId === scope.instanceId && entry.generation === scope.generation);
  }

  /** The current take as its operator sees it, or null. Tokens and sensor keys stay out. */
  function describeRecordingTake(scope) {
    const grant = currentGrant(scope);
    if (!grant) return null;
    const { id, acquisition, takeId, generation, state, receiverIds, roomId, programId, controllerId, screenId, routes, interruption, end } = grant;
    return {
      grantId: id ?? acquisition?.grantId, takeId, generation, state, receivers: receiverIds, roomId, programId, controllerId, screenId,
      sensors: routes.map(({ sourceId, kind, receiverIds: through }) => ({ id: sourceId, kind, receiverIds: through })),
      ...(interruption && { interruption }), ...(end && { end }), ...displayRoute?.describeDisplay(grant),
    };
  }

  function recordingHandbackStatus(scope) {
    const grant = currentGrant(scope);
    if (grant) {
      const { id, acquisition, takeId, generation, state, receiverIds } = grant;
      return { grantId: id ?? acquisition?.grantId, takeId, generation, state, receivers: receiverIds };
    }
    return workspace.withGeneration(scope, scope.generation, ({ assertCurrent }) => {
      const state = assertCurrent();
      const { generation, pendingHandback } = state;
      const takeId = pendingHandback?.takeId ?? state.takeId;
      const completed = takeId && store.completedHandback({
        instanceId: scope.instanceId, generation, takeId, grantId: pendingHandback?.grantId ?? state.takeGrantId,
      });
      return completed ? { grantId: completed.grantId, takeId, generation, state: 'returning', receivers: completed.receivers } : null;
    });
  }

  async function acceptRecordingSample(proof) {
    if (!proof?.event || Object.keys(proof).length !== sampleProofIds.length + 3 + Number(Object.hasOwn(proof, 'ant'))
      || !sampleProofIds.every(key => isRecordingId(proof[key])) || !isRecordingId(proof.participantId)
      || typeof proof.instanceId !== 'string' || !proof.instanceId) return false;

    const { instanceId, participantId, event } = proof;
    const { generation, takeId } = event;
    if (!isRecordingId(takeId) || typeof generation !== 'string' || !generation) return false;
    const identity = { instanceId, generation, takeId, participantId };
    return displayRoute.withRecordingSampleDisplay(identity, async grant => {
      const source = recordingSampleSource(grant, proof, now());
      if (!source || !receiverPort.matchesSampleTransport(grant, source.sourceId, proof)) return false;
      const delivered = (await fanout.accept(event, grant, proof.ant)).delivered === 1;
      if (delivered) workout?.add(grant, event);
      return delivered;
    });
  }

  /** A finished workout is saved after the ledger says so and its locks are free. */
  async function endTake(scope, { takeId, reason, grantId }) {
    let finished = null;
    let ended = false;
    try {
      return await handback.endTake(scope, takeId, reason, grantId, {
        beforeEnd(grant, at) {
          const live = grant.state === 'recording' && displayRoute?.operations.isRecordingDisplayAttached(grant);
          finished = live ? workout?.finish(grant, at) : null;
        },
        onEnded() { ended = true; },
      });
    } finally {
      if (ended && finished) await saveWorkout(finished);
    }
  }

  return Object.freeze({
    readActivePresentation(scope, { generation, takeId, takeGrantId }) {
      assertGeneration(scope, generation);
      const grant = store.list().find(candidate => candidate.instanceId === scope.instanceId
        && candidate.generation === generation && candidate.takeId === takeId);
      if (!grant?.id || grant.id !== takeGrantId || !['preparing', 'armed', 'recording'].includes(grant.state)
        || grant.expiresAt <= now()) denyRecording('TAKE_UNAVAILABLE');
      const { id, programId, presentationConfirmation } = grant;
      return structuredClone({ id, generation, takeId, programId, presentationConfirmation });
    },
    beginTake,
    startRecording,
    interruptTake: recovery.interruptTake,
    recoverAfterRestart: instanceId => recovery.recoverAfterRestart(instanceId, now()),
    async checkInterruptions(instanceId) {
      await recovery.expireLeases(instanceId, now());
      await displayRoute?.expireDisplay(now());
      // Publishing a new topology can interrupt a take from another process.
      const held = workout?.holds();
      if (held && !store.list().some(grant => grant.id === held && grant.state === 'recording')) workout.clear();
    },
    clearReadings,
    ...displayRoute?.operations,
    ...(displayRoute && { acceptRecordingSample }),
    ...(receiverPort && { acquireRecordingSources, recordingHandbackStatus, describeRecordingTake,
      /** The receivers that a take of this sensor would be refused for right now. */
      unavailableReceivers: route => checkHandbackCapability({ routes: [route], receiverIds: route.receiverIds })
        .then(() => [], error => error.receivers),
      endTake(scope, ref) {
        if (!ref || Object.keys(ref).length !== 4 || !isRecordingId(ref.grantId)) denyRecording('INVALID_RECORDING_SELECTION');
        assertGeneration(scope, ref.generation);
        return endTake(scope, ref);
      },
      handbackToHome(scope, ref) {
        if (!ref || Object.keys(ref).length !== 4) denyRecording('INVALID_RECORDING_SELECTION');
        assertGeneration(scope, ref.generation);
        return handback.handbackToHome(scope, ref);
      },
    }),
    async reserveRecording({ scope, ...selection } = {}) {
      return beginTake(scope, selection);
    },
    renewRecording(scope, ref) {
      return change(scope, ref, async (grant, { assertActive }) => {
        if (displayRoute && grant.acquisition?.status === 'acquired') {
          await withVerifiedDisplayReadiness(scope, grant, assertActive, readCurrent => {
            readCurrent();
            displayRoute.assertRenewableDisplay(grant);
          });
        }
        return { expiresAt: now() + leaseMs };
      });
    },
    armRecording(scope, ref, receipt) {
      return change(scope, ref, async (grant, { persist, assertActive }) => {
        if (grant.state !== 'preparing') denyRecording('INVALID_TRANSITION');
        if (receiverPort) {
          if (!issuedReceipts.has(receipt) || grant.acquisition?.grantId !== receipt.grantId) denyRecording('ACQUISITION_UNCONFIRMED');
          try {
            await withSelectionReadiness(scope, structuredClone(grant), async readCurrent => {
              readAcquisitionReadiness(grant, readCurrent, assertActive);
              if (await verifySourceAcquisition(grant, receipt, receiverPort) !== true) denyRecording('ACQUISITION_UNCONFIRMED');
              readAcquisitionReadiness(grant, readCurrent, assertActive);
            });
          } catch {
            recovery.interruptGrant(grant, persist, 'acquisition-failed', now());
            denyRecording('ACQUISITION_UNCONFIRMED');
          } finally {
            issuedReceipts.delete(receipt);
          }
        } else if (grant.acquisition || await verifyAcquisition?.(structuredClone(grant), receipt) !== true) {
          denyRecording('ACQUISITION_UNCONFIRMED');
        }
        return { state: 'armed' };
      });
    },
  });
}
