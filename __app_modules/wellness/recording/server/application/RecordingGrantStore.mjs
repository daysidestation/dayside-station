import { isRecordingSensorKind, validTakeSensorAliases } from './TakeSensorAliases.mjs';

const ID = /^[a-z0-9][a-z0-9._-]{0,127}$/;
const states = new Set(['preparing', 'armed', 'recording', 'interrupted', 'ended']);
const interruptionReasons = new Set(['expired', 'restart', 'route-unavailable', 'display-lost', 'controller-reboot', 'acquisition-failed']);

function validRecordingEnd(end) {
  return isRecordingId(end?.reason) && Number.isSafeInteger(end.at) && Object.keys(end).length === 2;
}

export function validRecordingInterruption(interruption) {
  return interruptionReasons.has(interruption?.reason) && Number.isSafeInteger(interruption.at)
    && Object.keys(interruption).length === 2;
}

export const isRecordingId = value => typeof value === 'string' && ID.test(value);
export const validRecordingIds = ids => Array.isArray(ids) && ids.length > 0 && ids.length <= 32
  && [...ids].every(isRecordingId) && new Set(ids).size === ids.length;
export const matchesRecordingIds = (left, right) =>
  left.length === right.length && left.every(id => right.includes(id));
export const denyRecording = code => { throw Object.assign(new Error('Recording grant unavailable'), { code }); };

export function validRecordingRoutes({ sourceIds, receiverIds, routes }) {
  return Array.isArray(routes) && routes.length === sourceIds.length
    && [...routes].every(route => isRecordingId(route?.sourceId) && validRecordingIds(route.receiverIds)
      && (route.kind === undefined || isRecordingSensorKind(route.kind)))
    && matchesRecordingIds(sourceIds, routes.map(route => route.sourceId))
    && matchesRecordingIds(receiverIds, [...new Set(routes.flatMap(route => route.receiverIds))]);
}

function validAcquisition(grant) {
  const acquisition = grant.acquisition;
  if (acquisition === undefined) return true;
  if (!isRecordingId(acquisition?.grantId)) return false;
  const { topologyDigest, sourceKeys } = acquisition;
  if (topologyDigest === null || sourceKeys === null) {
    if (topologyDigest !== null || sourceKeys !== null || acquisition.status !== 'blocked') return false;
  } else if (typeof topologyDigest !== 'string' || !/^[0-9a-f]{64}$/.test(topologyDigest) || !Array.isArray(sourceKeys)
    || sourceKeys.length === 0 || ![...sourceKeys].every(key => typeof key === 'string' && key.length > 0 && key.length <= 32)) {
    return false;
  }
  if (acquisition.status === 'blocked') return !Object.hasOwn(acquisition, 'stops');
  const stops = acquisition.stops;
  return acquisition.status === 'acquired' && Array.isArray(stops)
    && stops.length === grant.routes.reduce((count, route) => count + route.receiverIds.length, 0)
    && [...stops].every(stop => isRecordingId(stop?.id) && isRecordingId(stop.sourceId)
      && isRecordingId(stop.endpoint) && isRecordingId(stop.registrationId))
    && grant.routes.every(route => route.receiverIds.every(receiverId =>
      stops.some(stop => stop.sourceId === route.sourceId && stop.id === receiverId)));
}

function validateGrant(grant) {
  if (!grant || ![grant.takeId, grant.roomId, grant.programId, grant.controllerId, grant.screenId].every(isRecordingId)
    || typeof grant.instanceId !== 'string' || !grant.instanceId || typeof grant.generation !== 'string' || !grant.generation
    || !isRecordingId(grant.participantId) || !states.has(grant.state) || !Number.isSafeInteger(grant.expiresAt)
    || !validRecordingIds(grant.sourceIds) || !validRecordingIds(grant.receiverIds) || !validRecordingRoutes(grant) || !validAcquisition(grant)) {
    denyRecording('INVALID_RECORDING_LEDGER');
  }
  if ((grant.id !== undefined && (!isRecordingId(grant.id) || grant.acquisition && grant.acquisition.grantId !== grant.id))
    || (grant.state === 'interrupted'
      ? !isRecordingId(grant.id) || !validRecordingInterruption(grant.interruption)
        || grant.acquisition?.status === 'acquired'
      : grant.interruption !== undefined)
    || (grant.state === 'ended'
      ? !isRecordingId(grant.id) || !validRecordingEnd(grant.end) || grant.acquisition?.status !== 'blocked'
      : grant.end !== undefined)
    || (grant.controllerBootId !== undefined && !isRecordingId(grant.controllerBootId))) {
    denyRecording('INVALID_RECORDING_LEDGER');
  }
  if (grant.sources !== undefined && (!grant.acquisition || !validTakeSensorAliases(grant)
    || grant.sources.some(({ sourceId, kind }) => !grant.routes.some(route => route.sourceId === sourceId && route.kind === kind)))) {
    denyRecording('INVALID_RECORDING_LEDGER');
  }
}

function assertAvailable(grants, selection) {
  for (const grant of grants) {
    const id = grant.id ?? grant.acquisition?.grantId;
    if (id && id === (selection.id ?? selection.acquisition?.grantId)) denyRecording('INVALID_RECORDING_LEDGER');
    if (grant.sourceIds.some(id => selection.sourceIds.includes(id))) denyRecording('SOURCE_RESERVED');
    if (grant.receiverIds.some(id => selection.receiverIds.includes(id))) denyRecording('RECEIVER_RESERVED');
    if (grant.controllerId === selection.controllerId || grant.screenId === selection.screenId) denyRecording('EQUIPMENT_RESERVED');
    if (grant.instanceId === selection.instanceId && grant.takeId === selection.takeId) denyRecording('TAKE_RESERVED');
  }
}

export function createRecordingGrantStore(storage) {
  function validateLedger({ version, grants, handbacks = [] }) {
    if (version !== 1 || !Array.isArray(grants)) denyRecording('INVALID_RECORDING_LEDGER');
    if (!Array.isArray(handbacks) || new Set(handbacks.map(entry => entry?.grantId)).size !== handbacks.length
      || !handbacks.every(entry => entry && [entry.grantId, entry.id, entry.takeId].every(isRecordingId)
        && (entry.acquisitionId === undefined || isRecordingId(entry.acquisitionId))
        && typeof entry.instanceId === 'string' && entry.instanceId && typeof entry.generation === 'string' && entry.generation
        && Number.isSafeInteger(entry.releasedAt) && Number.isSafeInteger(entry.discardedEvents) && entry.discardedEvents >= 0
        && validRecordingIds(entry.receivers) && Array.isArray(entry.sourceKeys) && entry.sourceKeys.length
        && entry.sourceKeys.every(key => typeof key === 'string' && key.length > 0 && key.length <= 32))) {
      denyRecording('INVALID_RECORDING_LEDGER');
    }
    const seen = [];
    for (const grant of grants) {
      validateGrant(grant);
      assertAvailable(seen, grant);
      seen.push(grant);
    }
    return grants;
  }

  function replace(ledger, grants, index, changes, persist) {
    const next = { ...grants[index], ...changes };
    validateGrant(next);
    grants[index] = next;
    persist({ ...ledger, grants });
    return next;
  }

  return Object.freeze({
    list: () => validateLedger(storage.read()),
    completedHandback({ instanceId, generation, takeId, grantId }) {
      const ledger = storage.read();
      validateLedger(ledger);
      return ledger.handbacks?.findLast(entry => entry.instanceId === instanceId && entry.generation === generation
        && entry.takeId === takeId && (grantId === undefined || entry.grantId === grantId));
    },
    reserve(selection, operation) {
      return storage.exclusive(({ ledger, persist }) => {
        const grants = validateLedger(ledger);
        // Retain expired reservations until authorized handback can prove a safe boundary.
        assertAvailable(grants, selection);
        return operation((grant, beforePublish) => {
          validateGrant(grant);
          persist({ ...ledger, grants: [...grants, grant] }, beforePublish);
          return grant;
        });
      });
    },
    recover(matches, operation) {
      return storage.exclusive(({ ledger, persist }) => {
        const grants = validateLedger(ledger);
        return grants.flatMap((grant, index) => matches(grant)
          ? [operation(grant, changes => replace(ledger, grants, index, changes, persist))] : []);
      });
    },
    handback(ref, operation) {
      return storage.exclusive(({ ledger, persist, assertUnchanged, confirmPublication }) => {
        const grants = validateLedger(ledger);
        const inScope = entry => entry.instanceId === ref.instanceId && entry.generation === ref.generation;
        const index = grants.findIndex(grant => inScope(grant) && (grant.id ?? grant.acquisition?.grantId) === ref.grantId);
        const handbacks = ledger.handbacks ?? [];
        const completed = handbacks.find(entry => inScope(entry) && entry.grantId === ref.grantId);
        function release(boundary, beforePublish) {
          if (index < 0 || completed) denyRecording('TAKE_UNAVAILABLE');
          const next = { ...ledger, grants: grants.filter((_grant, offset) => offset !== index), handbacks: [...handbacks, boundary] };
          validateLedger(next);
          return persist(next, beforePublish, { allowUnconfirmed: true });
        }
        const takeClaimMayRemain = Boolean(completed && !grants.some(grant => inScope(grant) && grant.takeId === completed.takeId));
        return operation(grants[index], completed, release, assertUnchanged, takeClaimMayRemain, confirmPublication);
      });
    },
    update(ref, operation) {
      return storage.exclusive(({ ledger, persist, assertUnchanged }) => {
        const grants = validateLedger(ledger);
        const index = grants.findIndex(grant => grant.takeId === ref.takeId
          && grant.instanceId === ref.instanceId && grant.generation === ref.generation);
        if (index < 0) denyRecording('TAKE_UNAVAILABLE');
        return operation(grants[index], changes => replace(ledger, grants, index, changes, persist), assertUnchanged);
      });
    },
  });
}
