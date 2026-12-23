import { isRecordingSensorKind } from '../../../fitness/server/domain-recording-sample.mjs';
export { isRecordingSensorKind, sanitizeSensorEvent, validTakeSensorAliases } from '../../../fitness/server/domain-recording-sample.mjs';

export function createTakeSensorAliases(routes, nextId) {
  // Legacy reservations can still fence and acknowledge receivers.
  if (!routes.every(({ kind }) => isRecordingSensorKind(kind))) return undefined;
  return routes.map(({ sourceId, kind }) => ({ sourceId, kind, alias: `sensor-${nextId()}` }));
}
