// What is known of one device, from everything the fleet holds of it. Each place that says what a device does (Devices, the
// lists a play is sent from, "Rename or remove devices") asks here, so no two of them say different things of it.
import { deviceIdForScreen, screenIdFor } from '../house/houseApi.js';
import { BROWSER_UNCERTAIN_AFTER_MS, canonicalFleetEntries, canonicalFleetId, silenceMs } from './browserLiveness.js';
import { deviceLabel } from './deviceDisplay.js';
import { deviceStatus } from './deviceStatus.js';
import { deviceNow, stateOf } from './houseNow.js';

/** The report of a device: of the source it is worked through where the list names one, its cards and commands use the same. */
export function entryIn(byDevice, bySource, { id, sourceId }) {
  const entry = byDevice?.get(id) ?? null;
  return sourceId && entry?.sourceId !== sourceId ? bySource?.get(sourceId) ?? entry : entry;
}

/** What the household's list keeps of a device (its room, when the house last heard it). */
export const registeredAs = (registry, id) => registry?.byId?.get?.(screenIdFor(deviceIdForScreen(id))) ?? null;

/**
 * @param {object|null} fleet the fleet's context
 * @param {object} device
 * @param {object|null} entry its live report
 * @returns {{ text: string, doing: string, is: 'on'|'off'|'unsure', now: object|null }} `doing`: `text` without the room;
 *   `now`: what it has on (houseNow.js)
 */
export function statusIn(fleet, device, entry) {
  const activity = fleet?.activities?.get?.(device.id) ?? null;
  const now = deviceNow(device, { entry, activity, lost: fleet?.connection === 'lost' });
  return {
    ...deviceStatus(device, {
      name: deviceLabel(device), state: stateOf(device, entry), now, entry, activity,
      statesKnown: fleet?.statesKnown, registered: registeredAs(fleet?.registry, device.id),
    }),
    now,
  };
}

/**
 * Whether a device that something may be sent to does not report. Nothing is said while the devices have not answered,
 * or when it is this page that lost the house. A device that is only late with a report is not silent: that takes two
 * minutes. What it is used for has no part in it, so a read of its activities that is lost or refused changes nothing;
 * only when it was last in touch counts. A phone whose app is closed is not among them: nothing can be sent to it.
 */
export function notReporting(fleet, device, entry) {
  if (fleet?.statesKnown !== true || fleet.connection === 'lost' || !device || device.isLocal) return false;
  const activity = fleet.activities?.get?.(device.id) ?? null;
  const contactAt = activity?.heardAt ?? activity?.lastContactAt ?? null;
  const inTouch = contactAt != null && activity.status?.reachable !== false && silenceMs({ receivedAt: contactAt }) < BROWSER_UNCERTAIN_AFTER_MS;
  // A read that stands knows better than the household's list whether the device is there.
  const row = registeredAs(fleet.registry, device.id);
  const registered = contactAt == null ? row : { ...row, heardAt: contactAt, ...(!activity.stale && { online: false }) };
  const state = stateOf(device, entry);
  const status = deviceStatus(device, { name: deviceLabel(device), state, now: deviceNow(device, { entry }), entry, statesKnown: true, registered });
  return !status.needsApp && !inTouch && status.is === 'unsure' && ['uncertain', 'unknown'].includes(state);
}

/** The same of a row of the household's list. One no page and no device answers for (a closed browser) has only its row. */
export function screenStatus(fleet, screen) {
  const id = canonicalFleetId(screen.id, fleet?.registry?.byId);
  const device = fleet?.devices?.find((one) => one.id === id) ?? { id, name: screen.name };
  const bySource = fleet?.store?.getAll?.() ?? new Map();
  const entry = entryIn(fleet?.entries ?? canonicalFleetEntries(bySource, fleet?.registry?.byId), bySource, device);
  return statusIn(fleet && !registeredAs(fleet.registry, id) ? { ...fleet, registry: { byId: new Map([[screen.id, screen]]) } } : fleet, device, entry);
}
