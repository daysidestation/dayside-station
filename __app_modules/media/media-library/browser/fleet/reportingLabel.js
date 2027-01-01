import { stillPlays } from '../cast/castCopy.js';
import { findPlace } from './findDevice.js';
import { statusIn } from './fleetStatus.js';

// Use the same evidence as the picker. Waiting for the first fleet answer
// doesn't mean the chosen screen stopped reporting.
export function reportingLabel(label, fleet, ids) {
  if (!fleet?.statesKnown || !ids?.length) return label;
  const missing = ids.filter(id => {
    const device = findPlace(fleet.devices, id);
    if (!device || device.isLocal) return false;
    const entry = fleet.store?.getEntry?.(device.sourceId ?? device.id) ?? null;
    return stillPlays(statusIn(fleet, device, entry));
  });
  if (!missing.length) return label;
  return label + (ids.length === 1 ? ' · Not reporting' : ` · ${missing.length} not reporting`);
}
