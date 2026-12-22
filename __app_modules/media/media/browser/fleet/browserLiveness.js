import { screenIdFor, deviceIdForScreen } from '../house/houseApi.js';

export const BROWSER_UNCERTAIN_AFTER_MS = 120_000;

// Ranks below mirror browserDisplayState's own ordering. `ready`/`ended`/
// `error` come from sessionReducer's PLAYER_STATE_MAP and previously had no
// entry here at all, falling through to the `?? 99` default — worse than
// `off` (5) and `unknown` (6), so a live TV that was merely ready, ended, or
// erroring sorted BELOW devices that are off or not configured at all.
// `ready` (loaded, about to play) sits with `paused`; `ended` (finished, but
// was just playing) sits with `idle`/`stopped`; `error` (a real device
// reporting a real problem) still outranks `off`/`unknown` — a device we can
// hear from, even unhappily, is more "there" than one that isn't.
const ORDER = new Map([
  ['playing', 0], ['buffering', 0], ['stalled', 0],
  ['paused', 1], ['ready', 1], ['loading', 2], ['idle', 3], ['stopped', 3], ['ended', 3],
  ['uncertain', 4], ['error', 4], ['off', 5], ['unknown', 6],
]);

// Silence is measured from receipt on THIS observer's clock (`receivedAt`),
// never from the sender's own timestamp, which may be skewed.
export function silenceMs(entry, now = Date.now()) {
  const heard = entry?.receivedAt ?? entry?.lastSeenAt;
  return heard != null ? Math.max(0, now - new Date(heard).getTime()) : 0;
}

export function browserDisplayState({ connected, lastHeardMs = Infinity, state = 'unknown' } = {}) {
  // Two minutes of silence is uncertain whatever `connected` last said: a
  // missed disconnect (observer WS down, server restart) must not leave a
  // browser reading Playing forever. `>=` (not `>`): matches
  // mergeCanonicalFleetState's own boundary comparison — a re-render firing
  // exactly at the two-minute mark must flip this too.
  if (lastHeardMs >= BROWSER_UNCERTAIN_AFTER_MS) return 'uncertain';
  if (connected === true) return state === 'stopped' ? 'idle' : state;
  return ['playing', 'paused', 'buffering', 'stalled', 'loading'].includes(state)
    ? 'idle'
    : (state === 'stopped' ? 'idle' : state);
}

const ACTIVE = new Set(['playing', 'paused', 'buffering', 'stalled']);

export function canonicalFleetId(id, byId) {
  const screenId = screenIdFor(deviceIdForScreen(id));
  return deviceIdForScreen(byId?.get(screenId)?.id ?? screenId);
}

function preferred(next, current, id) {
  const active = ACTIVE.has(next.displayState);
  if (active !== ACTIVE.has(current.displayState)) return active;
  const receipt = entry => new Date(entry.receivedAt ?? 0).getTime();
  if (receipt(next) !== receipt(current)) return receipt(next) > receipt(current);
  if (next.sourceId === id || current.sourceId === id) return next.sourceId === id;
  return next.sourceId < current.sourceId;
}

// Keep the store keyed by transport identity. Only the display and activity
// subscription use the registry ID, even when a different source is playing.
export function canonicalFleetEntries(entries, byId, nowMs = Date.now()) {
  const result = new Map();
  for (const [sourceId, entry] of entries) {
    const id = canonicalFleetId(sourceId, byId);
    const state = entry.snapshot?.state;
    const lastHeardMs = silenceMs(entry, nowMs);
    let displayState = state;
    if (entry.offline) displayState = 'off';
    else if (sourceId.startsWith('browser:')) {
      displayState = browserDisplayState({ connected: entry.connected, lastHeardMs, state });
    } else if (lastHeardMs >= BROWSER_UNCERTAIN_AFTER_MS) displayState = 'uncertain';
    const candidate = { ...entry, sourceId, displayState };
    if (!result.has(id) || preferred(candidate, result.get(id), id)) result.set(id, candidate);
  }
  return result;
}

/**
 * Merge the authoritative live snapshot into every configured fleet row.
 *
 * A configured (physical) device has no WS-level "connected" signal the way
 * a browser tab does — `browserDisplayState`'s `connected` branch doesn't
 * apply to it. Instead this honours the SAME two-minute uncertainty window
 * (`BROWSER_UNCERTAIN_AFTER_MS`) purely from elapsed real time since the last
 * `device-state` broadcast (`receivedAt`, this observer's receipt time — a
 * sender's own `lastSeenAt` may be on a skewed clock): the merge trusts the live snapshot
 * fully for up to two minutes of silence — whether that silence is the
 * device itself going quiet or the WS dropping entirely (FleetProvider stops
 * receiving `device-state:*` either way, so `receivedAt` simply stops
 * advancing) — then reports `uncertain` once two minutes have actually
 * passed, rather than trusting a stale `playing` forever. `now` is
 * injectable so tests don't need real timers.
 */
export function mergeCanonicalFleetState(devices, entries, { now = Date.now } = {}) {
  return devices.map(device => {
    const entry = entries.get(device.id);
    if (!entry) {
      const state = device.state ?? 'unknown';
      return { ...device, state, displayState: state };
    }
    if (entry.offline === true) {
      return { ...device, state: 'off', displayState: 'off' };
    }
    const rawState = entry.snapshot?.state ?? device.state ?? 'unknown';
    const lastHeardMs = silenceMs(entry, now());
    // `>=` (not `>`): a re-render timer firing exactly at the boundary must
    // flip this, not wait for a strictly-later tick.
    const state = lastHeardMs >= BROWSER_UNCERTAIN_AFTER_MS ? 'uncertain' : rawState;
    return { ...device, state, displayState: state };
  });
}

/** How "there" a fleet row is: 0 playing … 6 unknown (lower is more there). */
export function liveRank(device) {
  return ORDER.get(device?.displayState ?? device?.state) ?? 99;
}

export function sortFleetDevices(devices) {
  return [...devices].sort((left, right) => {
    const rank = (ORDER.get(left.displayState ?? left.state) ?? 99) - (ORDER.get(right.displayState ?? right.state) ?? 99);
    return rank || String(left.name ?? left.id).localeCompare(String(right.name ?? right.id));
  });
}
