// Power-cut survival for screens (RQ-RELY-08).
//
// The backend's last canonical snapshot (DeviceLivenessService) lives only in
// server memory — a household power cut takes the server down with the
// screen — so each screen persists its own session in browser storage (the
// kiosk app's WebView keeps localStorage across a reboot) and re-adopts it PAUSED
// on cold start.
//
// Only a session somebody is still in is kept: playing, paused, buffering,
// loading or stalled. Stopped (`ready`), moved away, ended or idle clears the
// record, so a deliberately stopped screen is never resurrected. A restored
// session that was never resumed is marked `restored` and keeps its ORIGINAL
// `savedAt`; it is not offered a second time.
import getLogger from '../../../../frontend/src/lib/logging/Logger.js';

import { sameItems } from '@shared-contracts/media/clipQueueWire.mjs';

// The queue owner replaces nested metadata immutably, as on the socket.
// Keep one shallow comparison snapshot for the screen, never a JSON copy.
let savedQueue = null;
let _logger;
function logger() {
  if (!_logger) _logger = getLogger().child({ component: 'ScreenSessionPersistence' });
  return _logger;
}

export const SESSION_STORAGE_PREFIX = 'dayside.screen-session.v2:';
export const SESSION_MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const POWER_RESTORE_DELAY_MS = 2_500;
const RESTORABLE_STATES = new Set(['playing', 'paused', 'buffering', 'loading', 'stalled']);

const key = (deviceId) => `${SESSION_STORAGE_PREFIX}${deviceId}`;
const spotKey = deviceId => key(deviceId) + ':spot';
const currentOf = (snapshot) => {
  const q = snapshot?.queue;
  return Number.isInteger(q?.currentIndex) && q.currentIndex >= 0 ? q.items?.[q.currentIndex] ?? null : null;
};

function spotId(snapshot) {
  const item = currentOf(snapshot) ?? snapshot?.currentItem;
  return item?.queueItemId ?? item?.contentId ?? null;
}

/** The part of a snapshot worth restoring, or null when nobody is in a session. */
export function restorableSnapshot(snapshot) {
  if (!snapshot?.currentItem || !RESTORABLE_STATES.has(snapshot.state)) return null;
  if (!Array.isArray(snapshot.queue?.items) || snapshot.queue.items.length === 0) return null;
  if (snapshot.currentItem.isLive === true) return null;
  // A remote-timeline item (a phone on the playback hub): the phone holds the
  // position, and a restored stream would relay whatever it plays by then.
  if (snapshot.currentItem.remoteTimeline === true) return null;
  const { controls: _controls, ...rest } = snapshot;
  const meta = { ...rest.meta };
  delete meta.playbackOwner;
  delete meta.queueOwner;
  return { ...rest, meta };
}

function readRecord(deviceId) {
  const raw = window.localStorage.getItem(key(deviceId));
  if (!raw) return null;
  const record = JSON.parse(raw);
  if (record?.v !== 2) return null;
  try {
    const spot = JSON.parse(window.localStorage.getItem(spotKey(deviceId)));
    if (spot?.visit && spot.base === record.savedAt && Number.isFinite(Date.parse(spot.savedAt))) {
      const queue = { ...spot.visit.queue, items: record.snapshot.queue.items };
      const visit = { ...spot.visit, queue };
      if (spot.id && currentOf(visit)?.queueItemId === spot.id && restorableSnapshot(visit)) {
        record.snapshot = visit;
        record.modes = spot.modes;
        record.restored = spot.restored === true;
        record.savedAt = spot.savedAt;
        if (!record.restored && Number.isFinite(spot.position)) visit.position = spot.position;
      }
    } else if (!record.restored && spot?.id === spotId(record.snapshot) && spot.base === record.savedAt
        && Number.isFinite(spot.position) && Number.isFinite(Date.parse(spot.savedAt))) {
      record.snapshot.position = spot.position;
      record.savedAt = spot.savedAt;
    }
  } catch { /* A bad spot must not invalidate the queue. */ }
  return record;
}

export function clearPersistedSession(deviceId) {
  if (savedQueue?.deviceId === deviceId) savedQueue = null;
  try { window.localStorage.removeItem(key(deviceId)); window.localStorage.removeItem(spotKey(deviceId)); } catch { /* storage unavailable */ }
}

/**
 * Write the full session (queue included). A non-restorable snapshot CLEARS
 * the record. `restored` + `savedAt` carry a restored-never-resumed session's
 * original save time forward.
 * @returns {'saved'|'cleared'|'failed'}
 */
export function savePersistedSession(deviceId, snapshot, modes, { now = Date.now(), restored = false, savedAt = null } = {}) {
  if (!deviceId) return 'failed';
  const restorable = restorableSnapshot(snapshot);
  if (!restorable) { clearPersistedSession(deviceId); return 'cleared'; }
  try {
    const base = savedAt ?? new Date(now).toISOString();
    const { items, ...order } = restorable.queue;
    const id = currentOf(restorable)?.queueItemId;
    const concert = id && items.length >= 32 && items.some(item => item?.segment && item.surround);
    if (concert && savedQueue?.deviceId === deviceId && sameItems(items, savedQueue.items)) {
      // The full queue is already durable. Persist the new visit atomically,
      // including the original timestamp of a paused power restore.
      window.localStorage.setItem(spotKey(deviceId), JSON.stringify({
        base: savedQueue.base, id, savedAt: base, restored: !!restored,
        visit: { ...restorable, queue: order }, modes: modes ?? null,
      }));
      return 'saved';
    }
    savedQueue = null;
    window.localStorage.removeItem(spotKey(deviceId));
    window.localStorage.setItem(key(deviceId), JSON.stringify({
      v: 2, savedAt: base, restored: !!restored,
      snapshot: restorable, modes: modes ?? null,
    }));
    if (concert) savedQueue = { deviceId, base, items: items.map(item => ({ ...item })) };
    if (!restored) window.localStorage.setItem(spotKey(deviceId), JSON.stringify({ base, id: spotId(restorable) }));
    return 'saved';
  } catch (err) {
    savedQueue = null;
    logger().warn('persist-failed', { deviceId, error: err?.message });
    return 'failed';
  }
}

/** Cheap 5s tick: move the spot of the SAME current item; never rewrites the queue. */
export function updatePersistedSpot(deviceId, snapshot, now = Date.now()) {
  try {
    const spot = JSON.parse(window.localStorage.getItem(spotKey(deviceId)));
    if (spot?.restored || !spot?.id || spot.id !== spotId(snapshot) || !Number.isFinite(snapshot.position)) return false;
    window.localStorage.setItem(spotKey(deviceId), JSON.stringify({
      ...spot, position: snapshot.position, savedAt: new Date(now).toISOString(),
    }));
    return true;
  } catch (err) {
    logger().warn('spot-persist-failed', { deviceId, error: err?.message });
    return false;
  }
}

export function loadPersistedSession(deviceId, now = Date.now()) {
  if (!deviceId) return null;
  try {
    const record = readRecord(deviceId);
    if (!record) return null;
    const age = now - Date.parse(record.savedAt);
    const fresh = Number.isFinite(age) && age <= SESSION_MAX_AGE_MS;
    return {
      savedAt: record.savedAt,
      restored: record.restored === true,
      snapshot: fresh ? record.snapshot ?? null : null,
      modes: record.modes ?? null,
    };
  } catch (err) {
    logger().warn('load-failed', { deviceId, error: err?.message });
    return null;
  }
}
