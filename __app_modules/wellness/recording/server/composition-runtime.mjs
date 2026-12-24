import { createHash, randomBytes, randomUUID } from 'node:crypto';
import path from 'node:path';
import { createReceiverAcquisitionClient, listenRecordingSampleSocket } from '../../fitness/server/composition-receiver-acquisition.mjs';
import {
  acquireRecordingRuntimeOwnership, publishRecordingEquipment, publishRecordingPrograms, provisionRecordingGrantFile, readRecordingInput,
} from './adapters/RecordingGrantFile.mjs';
import { createRecordingWorkspaceFile, provisionRecordingWorkspaceFile } from './adapters/RecordingWorkspaceFile.mjs';
import { inspectRecordingSelection, listRecordingRooms, parseRecordingEquipment } from './application/RecordingEquipment.mjs';
import { isRecordingId } from './application/RecordingGrantStore.mjs';
import { createRecordingPrograms } from './application/RecordingPrograms.mjs';
import { createRecordingWorkspace } from './application/RecordingWorkspace.mjs';
import { createRecordingGrantRuntime, publishRecordingReceiverTopology } from './composition.mjs';

const text = input => input.bytes.toString('utf8');
const digest = value => createHash('sha256').update(value).digest('hex');

// Simulated equipment only. Filming with household hardware needs a separate
// authorization, so no other mode is accepted.
function controlRoot(recording) {
  if (recording?.mode !== 'synthetic' || !path.isAbsolute(recording.root ?? '')) throw new Error('Synthetic recording runtime required');
  return recording.root;
}

function programsFor(root, workspace, participantId) {
  return createRecordingPrograms({ workspace, participantId, digest, readCatalog: () => text(readRecordingInput(path.join(root, 'programs.json'))) });
}

/** Prepare one private directory. Run once per station; it never resets one. */
export function provisionRecordingRuntime(recording, { instanceId, generation = randomUUID() }) {
  const root = controlRoot(recording);
  provisionRecordingWorkspaceFile(root, { instanceId, generation });
  provisionRecordingGrantFile(root);
}

export async function publishRecordingRuntimeInputs(recording, { equipmentFile, programsFile, topologyFile }) {
  const root = controlRoot(recording);
  const read = file => {
    if (path.dirname(file) === root) throw new Error('Separate recording input required');
    return readRecordingInput(file);
  };
  const equipment = equipmentFile && read(equipmentFile);
  const programs = programsFile && read(programsFile);
  const topology = topologyFile && read(topologyFile);
  if (equipment) parseRecordingEquipment(text(equipment));
  if (programs) programsFor(root).validateCatalog(text(programs));
  if (topology) await publishRecordingReceiverTopology(root, topology.bytes, createReceiverAcquisitionClient(root));
  if (programs) await publishRecordingPrograms(root, programs.bytes);
  if (equipment) await publishRecordingEquipment(root, equipment.bytes);
}

const codeLetters = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** Eight characters a person can read from one screen and type on another. It works once, until the take starts. */
const createScreenCode = () => Array.from(randomBytes(8), byte => codeLetters[byte % 32]).join('');

export function createRecordingRuntime({ recording, receiverPort, workspaceStorage, readRecordingMetrics, saveWorkout, now, leaseMs }) {
  const root = controlRoot(recording);
  const workspace = createRecordingWorkspace({ storage: workspaceStorage ?? createRecordingWorkspaceFile(root), newId: randomUUID });
  const { participantId } = recording;
  if (!isRecordingId(participantId)) throw new Error('Recording participant required');
  const programs = programsFor(root, workspace, participantId);
  const equipmentFile = path.join(root, 'equipment.json');

  const { acceptRecordingSample, ...operations } = createRecordingGrantRuntime({
    controlRoot: root, workspace, saveWorkout, now, leaseMs,
    receiverPort: receiverPort ?? createReceiverAcquisitionClient(root),
    display: { createToken: () => randomBytes(32).toString('hex'), createCode: createScreenCode, readMetrics: readRecordingMetrics },
    withSelectionReadiness(scope, selection, operation) {
      let pinned;
      return operation(options => {
        const program = programs.readApproved(scope, selection);
        const current = readRecordingInput(equipmentFile);
        if (pinned && (current.identity !== pinned.identity || !current.bytes.equals(pinned.bytes))) {
          throw Object.assign(new Error('Recording equipment changed'), { code: 'RECORDING_READINESS_CHANGED' });
        }
        pinned ??= current;
        return { ...inspectRecordingSelection(parseRecordingEquipment(text(current)), scope, selection),
          programApproved: Boolean(program), participantId, ...(options?.includeProgram && program && { program }) };
      });
    },
  });

  function readable(read) {
    try { return read(); } catch { return null; }
  }

  /**
   * What an operator can film, what stands in the way, and the take in
   * progress. `rooms` or `programs` is null when its file cannot be read.
   */
  async function readRecordingOverview(scope, { screenId }) {
    const take = operations.describeRecordingTake(scope) ?? await operations.recordingHandbackStatus(scope);
    const rooms = readable(() => listRecordingRooms(parseRecordingEquipment(text(readRecordingInput(equipmentFile))), scope, { screenId }));
    // During a take its own steps check the receivers.
    if (!take && rooms) {
      await Promise.all(rooms.flatMap(room => room.sensors).map(async sensor => {
        const { id: sourceId, kind, receiverIds } = sensor;
        sensor.unavailableReceivers = sensor.problems.length ? [] : await operations.unavailableReceivers({ sourceId, kind, receiverIds });
      }));
    }
    return { instanceId: scope.instanceId, generation: scope.generation, take, rooms, programs: readable(programs.list) };
  }

  return Object.freeze({
    ...operations,
    readRecordingOverview,
    openOperatorScope: workspace.openScope,
    advanceGeneration: workspace.advanceGeneration,
    reviewPresentation: programs.reviewPresentation,
    listenRecordingSamples: () => listenRecordingSampleSocket(root, acceptRecordingSample),
  });
}

/**
 * Take ownership of the directory, interrupt whatever a previous process left
 * running, then accept samples. Leases expire here even when nobody asks.
 */
export async function listenRecordingRuntime({ recording, runtime, instanceId, checkEveryMs = 1_000 }) {
  const ownership = await acquireRecordingRuntimeOwnership(controlRoot(recording));
  let samples;
  let watchdog;
  let checking;
  let closing;

  function close() {
    closing ??= (async () => {
      clearInterval(watchdog);
      runtime.clearReadings();
      await checking;
      try { await samples?.close(); } finally { await ownership.release(); }
    })();
    return closing;
  }

  async function check() {
    try { ownership.assertCurrent(); } catch {
      // Another process may own this directory now. Stop taking its samples.
      clearInterval(watchdog);
      runtime.clearReadings();
      const lost = samples;
      samples = undefined;
      await lost.close();
      return;
    }
    await runtime.checkInterruptions(instanceId);
  }

  try {
    await runtime.recoverAfterRestart(instanceId);
    ownership.assertCurrent();
    samples = await runtime.listenRecordingSamples();
    watchdog = setInterval(() => {
      checking ??= check().catch(() => {}).finally(() => { checking = undefined; });
    }, checkEveryMs);
    watchdog.unref();
    return Object.freeze({ close });
  } catch (error) {
    await close();
    throw error;
  }
}
