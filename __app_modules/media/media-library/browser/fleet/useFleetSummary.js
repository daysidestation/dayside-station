import { canonicalFleetEntries } from './browserLiveness.js';
// frontend/src/modules/Media/fleet/useFleetSummary.js
// Fleet-at-a-glance numbers for the dock indicator.
import { useCallback, useSyncExternalStore } from 'react';
import { useFleetContext } from "./useFleetContext.js";

const ACTIVE_STATES = new Set(['playing', 'paused', 'buffering', 'stalled']);

export function useFleetSummary() {
  const { store, devices, activities, registry, entries } = useFleetContext();
  const subscribe = useCallback((cb) => store.subscribeAll(cb), [store]);
  const get = useCallback(() => store.getAll(), [store]);
  const byDevice = useSyncExternalStore(subscribe, get, get);

  let active = 0;
  let playing = 0;
  let paused = 0;
  const selected = entries ?? canonicalFleetEntries(byDevice, registry?.byId);
  for (const { displayState: state } of selected.values()) {
    if (ACTIVE_STATES.has(state)) active += 1;
    if (state === 'playing') playing += 1;
    if (state === 'paused') paused += 1;
  }
  const live = devices.map(d => activities?.get(d.id)).filter(frame =>
    frame?.status?.reachable !== false && frame?.activities.length);
  // Counted still, so that a brief drop does not take the indicator away; it says how many of them are old.
  const old = live.filter(frame => frame.stale).length;
  return { live, old, active, playing, paused, total: devices.length, byDevice };
}

export default useFleetSummary;
