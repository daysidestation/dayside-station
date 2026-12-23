import { validRecordingIds, validRecordingRoutes, matchesRecordingIds } from './RecordingGrantStore.mjs';

const receiverFields = ['id', 'endpoint', 'registrationId'];
const stopFields = ['grantId', 'instanceId', 'generation', 'takeId', 'sourceId', 'receiverId', 'registrationId'];
const validReceiver = target => receiverFields.every(field => typeof target?.[field] === 'string' && target[field].length > 0);
const sameReceiver = (left, right) => receiverFields.every(field => left[field] === right[field]);

async function readRoutes(grant, enumerateReceivers, signal, observeCurrent) {
  const routes = await Promise.all(grant.routes.map(async ({ sourceId, receiverIds }) => {
    const receivers = await enumerateReceivers(sourceId, { signal, observeCurrent });
    if (!Array.isArray(receivers) || ![...receivers].every(validReceiver)
      || !matchesRecordingIds(receiverIds, receivers.map(({ id }) => id))) {
      throw new Error('Recording receiver coverage changed');
    }
    return { sourceId, receivers: receivers.map(target =>
      Object.fromEntries(receiverFields.map(field => [field, target[field]]))) };
  }));
  signal.throwIfAborted();
  return routes;
}

function requestedStop(grant, grantId, sourceId, receiver) {
  const { instanceId, generation, takeId } = grant;
  return { grantId, instanceId, generation, takeId, sourceId, receiverId: receiver.id, registrationId: receiver.registrationId };
}

export function createSourceAcquisitionService({
  fenceSources, assertCurrent, confirmSources, enumerateReceivers, stopHomeDelivery, withDeadline,
  withReadiness = operation => operation(), timeoutMs = 3_000,
}) {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) throw new Error('Invalid acquisition timeout');
  return Object.freeze({
    async acquireSources(grant) {
      if (!validRecordingIds(grant?.sourceIds) || !validRecordingIds(grant.receiverIds) || !validRecordingRoutes(grant)) {
        throw new Error('Invalid recording grant routes');
      }
      const grantId = await fenceSources(grant);
      try {
        return await withReadiness(async readCurrent => {
          const { stops } = await withDeadline(timeoutMs, async signal => {
            assertCurrent(readCurrent);
            const routes = await readRoutes(grant, enumerateReceivers, signal);
            const stops = [];
            for (const { sourceId, receivers } of routes) {
              for (const receiver of receivers) {
                assertCurrent(readCurrent);
                const request = requestedStop(grant, grantId, sourceId, receiver);
                const ack = await stopHomeDelivery(receiver, sourceId, request, { signal });
                signal.throwIfAborted();
                if (ack?.stopped !== true || !stopFields.every(field => ack[field] === request[field])) {
                  throw new Error('Recording receiver stop unconfirmed');
                }
                stops.push({ sourceId, ...receiver });
              }
            }
            const current = await readRoutes(grant, enumerateReceivers, signal);
            if (routes.some(({ receivers }, index) => receivers.some(receiver =>
              !current[index].receivers.some(other => sameReceiver(receiver, other))))) {
              throw new Error('Recording receiver changed during handoff');
            }
            assertCurrent(readCurrent);
            return { stops };
          });
          const receipt = {
            grantId, stoppedReceivers: [...new Set(stops.map(({ id }) => id))], blockedSources: [], stops,
          };
          assertCurrent(readCurrent);
          confirmSources(receipt);
          return receipt;
        });
      } catch {
        // The fence was durable before contacting a receiver. Failure and
        // late acknowledgements leave it in place for operator handback.
        throw Object.assign(new Error('Recording source acquisition blocked'), {
          code: 'ACQUISITION_BLOCKED', blockedSources: [...grant.sourceIds],
        });
      }
    },
  });
}

export async function verifyCurrentReceiverRegistrations(grant, { enumerateReceivers, withDeadline, timeoutMs = 3_000 }, observeCurrent) {
  const acquisition = grant.acquisition;
  if (acquisition?.status !== 'acquired') return false;
  try {
    const current = await withDeadline(timeoutMs, signal => readRoutes(grant, enumerateReceivers, signal, observeCurrent));
    return current.every(({ sourceId, receivers }) => receivers.every(receiver =>
      acquisition.stops.some(stop => stop.sourceId === sourceId && sameReceiver(stop, receiver))));
  } catch {
    return false;
  }
}

export async function verifySourceAcquisition(grant, receipt, receiverPort) {
  if (!receipt || grant.acquisition?.grantId !== receipt.grantId
    || !Array.isArray(receipt.blockedSources) || receipt.blockedSources.length !== 0
    || !validRecordingIds(receipt.stoppedReceivers) || !matchesRecordingIds(grant.receiverIds, receipt.stoppedReceivers)) return false;
  return verifyCurrentReceiverRegistrations(grant, receiverPort);
}
