import { isRecordingId } from './RecordingGrantStore.mjs';
import { isRecordingSensorKind } from './TakeSensorAliases.mjs';

const ids = value => Array.isArray(value) && [...value].every(id => typeof id === 'string');

/** Rooms and simulated equipment an operator can select for a take. */
export function parseRecordingEquipment(text) {
  const inventory = JSON.parse(text);
  if (inventory?.version !== 1 || inventory.mode !== 'synthetic' || !Array.isArray(inventory.rooms)
    || !inventory.rooms.every(room => typeof room?.id === 'string' && Array.isArray(room.sources) && ids(room.activeHomeWorkoutIds))) {
    throw new Error('Invalid synthetic equipment');
  }
  return inventory;
}

/** Observe the selected equipment. Anything ambiguous reports as unhealthy or unmapped. */
export function inspectRecordingSelection(inventory, scope, selection) {
  const matching = inventory.rooms.filter(room => room.id === selection.roomId);
  const room = matching[0];
  if (matching.length !== 1 || room.healthy !== true || room.controller?.id !== selection.controllerId
    || room.controller.paired !== true || !Array.isArray(room.receiverIds)) return { healthy: false };
  const others = inventory.rooms.filter(other => other !== room);
  if (others.some(other => other.controller?.id === selection.controllerId)) return { healthy: false };
  const { bootId: controllerBootId } = room.controller;
  if (controllerBootId !== undefined && !isRecordingId(controllerBootId)) return { healthy: false };
  const screenConfirmed = room.screen?.id === selection.screenId && room.screen.confirmed === true
    && room.screen.instanceId === scope.instanceId && room.screen.generation === scope.generation
    && !others.some(other => other.screen?.id === selection.screenId);
  const sources = inventory.rooms.flatMap(entry => entry.sources);
  const routes = selection.sourceIds.flatMap(sourceId => {
    const found = sources.filter(source => source?.id === sourceId);
    const source = found[0];
    if (found.length !== 1 || !room.sources.includes(source) || !isRecordingSensorKind(source.kind) || !ids(source.receiverIds)
      || !source.receiverIds.every(receiverId => room.receiverIds.includes(receiverId))) return [];
    return [{ sourceId, kind: source.kind, receiverIds: source.receiverIds }];
  });
  const selected = [selection.roomId, selection.controllerId, selection.screenId, ...selection.sourceIds, ...selection.receiverIds];
  const homeWorkoutActive = inventory.rooms.some(entry => entry.activeHomeWorkoutIds.some(id => selected.includes(id)));
  return { healthy: true, screenConfirmed, routes, homeWorkoutActive, controllerBootId };
}
