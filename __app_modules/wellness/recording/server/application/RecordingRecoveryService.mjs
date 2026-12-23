import { uuid } from '#system/utils/id.mjs';
import { denyRecording, isRecordingId, validRecordingInterruption } from './RecordingGrantStore.mjs';

export function interruptedRecordingChanges(grant, reason, now, captureFence) {
  const interruption = { reason, at: now };
  if (!validRecordingInterruption(interruption)) denyRecording('INVALID_RECORDING_INTERRUPTION');
  const id = grant.id ?? grant.acquisition?.grantId ?? uuid();
  let acquisition = grant.acquisition;
  if (acquisition) {
    const { stops: _stops, ...fence } = acquisition;
    acquisition = { ...fence, status: 'blocked' };
  } else if (captureFence) {
    acquisition = { grantId: id, ...captureFence(grant), status: 'blocked' };
  }
  return { id, state: 'interrupted', interruption, ...(acquisition && { acquisition }) };
}

export function createRecordingRecoveryService({ store, captureFence, neutralize }) {
  function interruptGrant(grant, persist, reason, now) {
    if (grant.state === 'interrupted' || grant.state === 'ended') return grant;
    const changes = interruptedRecordingChanges(grant, reason, now, captureFence);
    neutralize?.(grant);
    return persist(changes);
  }

  async function interruptTake({ grantId, reason, now }) {
    if (!isRecordingId(grantId) || !validRecordingInterruption({ reason, at: now })) denyRecording('INVALID_RECORDING_INTERRUPTION');
    const [grant] = await store.recover(
      candidate => (candidate.id ?? candidate.acquisition?.grantId) === grantId,
      (candidate, persist) => interruptGrant(candidate, persist, reason, now),
    );
    if (!grant) denyRecording('TAKE_UNAVAILABLE');
    return { takeId: grant.takeId, generation: grant.generation, blocked: true, sessionStatus: grant.state };
  }

  function recover(instanceId, now, restarting) {
    const matches = grant => grant.instanceId === instanceId && grant.state !== 'interrupted' && grant.state !== 'ended'
      && (restarting || grant.expiresAt <= now);
    if (!restarting && !store.list().some(matches)) return [];
    return store.recover(matches, (grant, persist) =>
      interruptGrant(grant, persist, grant.expiresAt <= now ? 'expired' : 'restart', now));
  }

  return Object.freeze({
    interruptTake, interruptGrant,
    recoverAfterRestart: (instanceId, now) => recover(instanceId, now, true),
    expireLeases: (instanceId, now) => recover(instanceId, now, false),
  });
}
