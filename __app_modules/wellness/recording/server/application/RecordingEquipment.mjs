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

/**
 * Every room as an operator can choose it, with what stands in the way of a
 * take there. `inspectRecordingSelection` decides; this only names its reasons.
 */
export function listRecordingRooms(inventory, scope, { screenId }) {
  return inventory.rooms.map(room => {
    const { controller, screen } = room;
    const inspect = (sourceIds, receiverIds) => inspectRecordingSelection(inventory, scope,
      { roomId: room.id, controllerId: controller?.id, screenId: screen?.id, sourceIds, receiverIds });
    const seen = inspect([], []);
    const problems = [];
    if (room.healthy !== true) problems.push('room-unhealthy');
    if (controller?.paired !== true) problems.push('controller-unpaired');
    if (!problems.length && !seen.healthy) problems.push('equipment-unclear');
    // The station serves one screen, whatever the list says about others.
    if (screen?.id !== screenId) problems.push('screen-elsewhere');
    else if (seen.healthy && !seen.screenConfirmed) problems.push('screen-unconfirmed');
    if (seen.homeWorkoutActive) problems.push('home-workout-active');
    const sensors = room.sources.filter(source => isRecordingId(source?.id)).map(({ id, kind, receiverIds }) => {
      const through = ids(receiverIds) ? receiverIds : [];
      const { routes = [], homeWorkoutActive } = inspect([id], through);
      const usable = !seen.healthy || (through.length > 0 && routes.length === 1);
      return { id, kind: String(kind), receiverIds: through,
        problems: [...(usable ? [] : ['sensor-unclear']), ...(homeWorkoutActive && !seen.homeWorkoutActive ? ['home-workout-active'] : [])] };
    });
    return { id: room.id, controllerId: controller?.id ?? null, screenId: screen?.id ?? null, sensors, problems };
  });
}
