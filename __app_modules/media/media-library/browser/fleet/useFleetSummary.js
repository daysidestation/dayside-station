import { canonicalFleetEntries } from './browserLiveness.js';
// frontend/src/modules/Media/fleet/useFleetSummary.js
// What is on in the house, in numbers: for the header's house indicator and the
// mark on the phone's Devices button.
import { useCallback, useSyncExternalStore } from 'react';
import { useFleetContext } from "./useFleetContext.js";

const ACTIVE_STATES = new Set(['playing', 'paused', 'buffering', 'stalled']);

export function useFleetSummary() {
  const { store, devices, activities, registry, entries, connection } = useFleetContext();
  const subscribe = useCallback((cb) => store.subscribeAll(cb), [store]);
  const get = useCallback(() => store.getAll(), [store]);
  const byDevice = useSyncExternalStore(subscribe, get, get);

  let active = 0;
  let playing = 0;
  let paused = 0;
  const now = new Set();
  const before = new Set();
  const selected = entries ?? canonicalFleetEntries(byDevice, registry?.byId);
  for (const [id, { displayState: state, isStale }] of selected) {
    if (!ACTIVE_STATES.has(state)) continue;
    active += 1;
    // Playing and paused are said of now: what a screen reported before it, or
    // the house, went out of reach is old.
    if (isStale || connection === 'lost') { before.add(id); continue; }
    now.add(id);
    if (state === 'playing') playing += 1;
    if (state === 'paused') paused += 1;
  }
  const live = devices.map(d => activities?.get(d.id)).filter(frame =>
    frame?.status?.reachable !== false && frame?.activities.length);
  // Counted still, so that a brief drop does not take the indicator away; it says how many of them are old.
  const old = live.filter(frame => frame.stale).length;
  for (const { id } of devices) {
    const frame = activities?.get(id);
    if (!frame) continue;
    // A fresh read of what a screen is in use for outweighs an old report of playback.
    if (!frame.stale) before.delete(id);
    if (live.includes(frame)) (frame.stale ? before : now).add(id);
  }
  for (const id of now) before.delete(id);
  // `onNow`: devices with something on, as far as is known now. `onBefore`: those where all that is known is old.
  return { live, old, onNow: now.size, onBefore: before.size, active, playing, paused, total: devices.length, byDevice };
}

export default useFleetSummary;
