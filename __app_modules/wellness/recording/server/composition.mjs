import { createRecordingGrantFile, publishRecordingReceiverTopology as publishReceiverTopology } from './adapters/RecordingGrantFile.mjs';
import { createRecordingGrantService } from './application/RecordingGrantService.mjs';
import { interruptedRecordingChanges } from './application/RecordingRecoveryService.mjs';
import { createRecordingGrantStore } from './application/RecordingGrantStore.mjs';

export { sanitizeSensorEvent } from './application/TakeSensorAliases.mjs';

export {
  acquireRecordingRuntimeOwnership, provisionRecordingGrantFile as provisionRecordingGrantControl,
  publishRecordingEquipment, publishRecordingPrograms,
} from './adapters/RecordingGrantFile.mjs';

function scheduleSampleExpiry(operation, delay) {
  const task = setTimeout(operation, delay);
  task.unref();
  return () => clearTimeout(task);
}

export function createRecordingGrantRuntime({ controlRoot, ...options }) {
  const store = createRecordingGrantStore(createRecordingGrantFile(controlRoot));
  return createRecordingGrantService({ ...options, store, scheduleSampleExpiry });
}

export function publishRecordingReceiverTopology(root, bytes, receiverPort) {
  return publishReceiverTopology(root, bytes, receiverPort, (previous, next) => {
    if (previous === next || previous.state === 'interrupted' || previous.state === 'ended') return next;
    return { ...next, ...interruptedRecordingChanges(next, 'route-unavailable', Date.now()) };
  });
}
