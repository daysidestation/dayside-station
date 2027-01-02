import { findPlace } from './findDevice.js';
import { entryIn, notReporting } from './fleetStatus.js';
import { deviceStateLabel } from '../shell/stateCopy.js';

// Said before the press, where a play would go (fleetStatus.js notReporting). Waiting for the first fleet answer
// doesn't mean the chosen screen stopped reporting, and a report or two late is not silence.
/** What to say of the chosen devices that do not report ("Not reporting", "2 not reporting"), else null. */
export function reportingNote(fleet, ids) {
  if (!fleet?.statesKnown || !ids?.length) return null;
  const missing = ids.filter(id => {
    const device = findPlace(fleet.devices, id);
    if (!device) return false;
    // The report Devices reads for it, by the device or the source it is worked through.
    const entry = entryIn(fleet.entries, fleet.store?.getAll?.(), device) ?? fleet.store?.getEntry?.(device.sourceId ?? device.id) ?? null;
    return notReporting(fleet, device, entry);
  });
  if (!missing.length) return null;
  return ids.length === 1 ? deviceStateLabel('unknown') : `${missing.length} not reporting`;
}

export function reportingLabel(label, fleet, ids) {
  const note = reportingNote(fleet, ids);
  return note ? `${label} · ${note}` : label;
}
