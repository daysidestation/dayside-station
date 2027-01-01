import { stillPlays } from '../cast/castCopy.js';
import { findPlace } from './findDevice.js';
import { statusIn } from './fleetStatus.js';
import { deviceStateLabel } from '../shell/stateCopy.js';

// Use the same evidence as the picker. Waiting for the first fleet answer
// doesn't mean the chosen screen stopped reporting.
/** What to say of the chosen devices that do not report ("Not reporting", "2 not reporting"), else null. */
export function reportingNote(fleet, ids) {
  if (!fleet?.statesKnown || !ids?.length) return null;
  const missing = ids.filter(id => {
    const device = findPlace(fleet.devices, id);
    if (!device || device.isLocal) return false;
    const entry = fleet.store?.getEntry?.(device.sourceId ?? device.id) ?? null;
    return stillPlays(statusIn(fleet, device, entry));
  });
  if (!missing.length) return null;
  return ids.length === 1 ? deviceStateLabel('unknown') : `${missing.length} not reporting`;
}

export function reportingLabel(label, fleet, ids) {
  const note = reportingNote(fleet, ids);
  return note ? `${label} · ${note}` : label;
}
