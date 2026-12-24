import { uuid } from '#system/utils/id.mjs';
import { denyRecording, isRecordingId, matchesRecordingIds, validRecordingIds } from './RecordingGrantStore.mjs';

const terminal = grant => grant.state === 'ended' || grant.state === 'interrupted';
const endReceipt = grant => ({
  takeId: grant.takeId, grantId: grant.id, generation: grant.generation, blocked: true, sessionStatus: grant.state,
});
const handbackReceipt = (restored, discardedEvents = 0, quietReceivers = [], homeSessionId) => ({
  restored, discardedEvents, homeSessionFresh: restored, quietReceivers, ...(homeSessionId && { homeSessionId }),
});
const completedReceipt = completion =>
  handbackReceipt(true, completion.discardedEvents, completion.receivers, completion.id);
const needsVerification = receipt => ({ ...receipt, verificationRequired: true });

export function createRecordingHandbackService({ store, receiverPort, withTakeHandback, neutralize, now }) {
  async function endTake(scope, takeId, reason, grantId, { beforeEnd, onEnded } = {}) {
    if (!isRecordingId(takeId) || !isRecordingId(reason)) denyRecording('INVALID_RECORDING_SELECTION');
    const { instanceId, generation } = scope;
    return store.update({ instanceId, generation, takeId }, (grant, persist, assertLedger) =>
      withTakeHandback(scope, takeId, ({ assertCurrent }) => {
        assertCurrent();
        assertLedger();
        if (grantId !== undefined && grantId !== (grant.id ?? grant.acquisition?.grantId)) denyRecording('TAKE_UNAVAILABLE');
        if (terminal(grant)) return endReceipt(grant);
        const id = grant.id ?? grant.acquisition?.grantId ?? uuid();
        const { stops: _stops, ...fence } = grant.acquisition ?? receiverPort.captureFence(grant);
        const acquisition = { ...fence, grantId: id, status: 'blocked' };
        const at = now();
        beforeEnd?.(grant, at);
        neutralize(grant);
        const ended = persist({ id, state: 'ended', end: { reason, at }, acquisition });
        onEnded?.();
        return endReceipt(ended);
      }, { grantId: grant.id ?? grant.acquisition?.grantId }));
  }

  async function handbackToHome(scope, { grantId, receivers }) {
    if (!isRecordingId(grantId) || !validRecordingIds(receivers)) denyRecording('INVALID_RECORDING_SELECTION');
    const { instanceId, generation } = scope;
    return store.handback({ instanceId, generation, grantId }, async (
      grant, completed, release, assertLedger, takeClaimMayRemain, confirmPublication,
    ) => {
      if (completed) {
        if (!matchesRecordingIds(completed.receivers, receivers)) return handbackReceipt(false);
        const receipt = completedReceipt(completed);
        try {
          if (!confirmPublication()) return needsVerification(receipt);
          if (takeClaimMayRemain) {
            await withTakeHandback(scope, completed.takeId, ({ closeTake }) => closeTake(), { allowClosed: true, grantId });
          }
          return receipt;
        } catch {
          return needsVerification(receipt);
        }
      }
      if (!grant || !terminal(grant) || !matchesRecordingIds(grant.receiverIds, receivers)) return handbackReceipt(false);
      const acquisitionId = uuid();
      const quietReceivers = [];
      const acquisitionUnavailableReceivers = [];
      let discardedEvents = 0;
      let completedRelease;
      let publicationConfirmed = false;
      try {
        await withTakeHandback(scope, grant.takeId, ({ assertCurrent, closeTake }) =>
          receiverPort.withFencedIdentities(grant, async (sourceKeys, assertTopology) => {
            const observations = [];
            const assertBoundary = () => {
              assertCurrent();
              assertLedger();
              assertTopology();
              for (const observe of observations) observe();
            };
            const enumerate = (sourceId, signal) => receiverPort.enumerateReceivers(sourceId, {
              signal, forHandback: true, observeCurrent: observe => observations.push(observe),
            });
            await receiverPort.withDeadline(3_000, async signal => {
              const results = await Promise.all(grant.routes.map(async ({ sourceId, receiverIds }) => {
                const found = await enumerate(sourceId, signal);
                if (!Array.isArray(found) || !matchesRecordingIds(receiverIds, found.map(receiver => receiver.id))) {
                  return { receiverIds, acknowledged: [] };
                }
                const replies = await Promise.allSettled(found.map(async receiver => {
                  const request = { grantId, instanceId, generation, takeId: grant.takeId, sourceId,
                    receiverId: receiver.id, registrationId: receiver.registrationId, acquisitionId };
                  if (!isRecordingId(receiver.endpoint) || !isRecordingId(receiver.registrationId)) return;
                  const ack = await receiverPort.closeRecordingDelivery(receiver, request, { signal });
                  if (ack && Object.entries(request).every(([key, value]) => ack[key] === value)
                    && Number.isSafeInteger(ack.discardedEvents) && ack.discardedEvents >= 0) {
                    return { id: receiver.id, discardedEvents: ack.discardedEvents, quiet: ack.quiet === true,
                      acquisitionUnavailable: ack.inputAcquisitionUnavailable === true };
                  }
                }));
                return { receiverIds, acknowledged: replies.flatMap(reply => reply.status === 'fulfilled' && reply.value ? [reply.value] : []) };
              }));
              signal.throwIfAborted();
              for (const id of grant.receiverIds) {
                const routes = results.filter(route => route.receiverIds.includes(id));
                if (routes.every(route => route.acknowledged.some(receiver => receiver.id === id && receiver.quiet))) {
                  quietReceivers.push(id);
                }
                if (routes.some(route => route.acknowledged.some(receiver => receiver.id === id && receiver.acquisitionUnavailable))) {
                  acquisitionUnavailableReceivers.push(id);
                }
              }
              discardedEvents = results.flatMap(route => route.acknowledged).reduce((total, ack) => total + ack.discardedEvents, 0);
            });
            assertBoundary();
            if (quietReceivers.length !== receivers.length) return;
            const boundary = { grantId, acquisitionId, instanceId, generation, takeId: grant.takeId,
              id: uuid(), releasedAt: now(), sourceKeys, receivers: [...quietReceivers], discardedEvents };
            // Publish the durable home ingress boundary first. A failed workspace
            // write still blocks reset, and retrying this grant finishes cleanup.
            publicationConfirmed = release(boundary, assertBoundary);
            completedRelease = boundary;
            if (publicationConfirmed) closeTake();
          }, { requireReceiverCoverage: true }), { grantId });
      } catch (error) {
        if (completedRelease) return needsVerification(completedReceipt(completedRelease));
        const blocked = handbackReceipt(false, discardedEvents);
        if (error.code === 'RECORDING_PUBLICATION_UNCERTAIN') return needsVerification(blocked);
        // A failed recheck invalidates acknowledgements from this attempt.
        return blocked;
      }
      if (!completedRelease) return {
        ...handbackReceipt(false, discardedEvents, quietReceivers),
        ...(acquisitionUnavailableReceivers.length && { acquisitionUnavailableReceivers }),
      };
      const receipt = completedReceipt(completedRelease);
      return publicationConfirmed ? receipt : needsVerification(receipt);
    });
  }

  return Object.freeze({
    endTake,
    handbackToHome(scope, input) {
      if (input?.operatorConfirmed !== true) return Promise.resolve(handbackReceipt(false));
      return handbackToHome(scope, input);
    },
  });
}
