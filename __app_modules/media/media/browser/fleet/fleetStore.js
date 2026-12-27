// frontend/src/modules/Media/fleet/fleetStore.js
// Live per-device session state. Plain store with PER-DEVICE subscription
// granularity: a 5s heartbeat from one device re-renders that device's card,
// not the whole fleet (N2.1). Devices go stale individually when their
// heartbeats stop (§7.4 client side); a WS drop marks everything stale at
// once (C4.4). Offline broadcasts keep the last snapshot visible (C9.6).
import { sourceSession } from '../../../../../shared/contracts/media/effectiveSession.mjs';
import { sessionDocumentOf } from "./openDocument.js";
import { TIMING } from "../constants.js";
import mediaLog from "../logging/mediaLog.js";

/** How long the last open document stands after the first lost read. */
export const LOST_DOCUMENT_MS = 15_000;

export function createFleetStore({ timing = TIMING, setTimeoutFn = setTimeout, clearTimeoutFn = clearTimeout } = {}) {
  let byDevice = new Map();
  const allSubs = new Set();
  const deviceSubs = new Map(); // deviceId -> Set<fn>
  const staleTimers = new Map(); // deviceId -> timer
  // The document open on each device (openDocument.js): from its activities,
  // else from its session. No key: not known. Its own subscriptions, so a
  // page turn is never taken for a session report.
  const documents = new Map();
  const sessionDocuments = new Map();
  const documentSubs = new Map(); // deviceId -> Set<fn>
  const losing = new Map(); // deviceId -> timer, from the first lost read
  const found = (deviceId) => { clearTimeoutFn(losing.get(deviceId)); losing.delete(deviceId); };
  const documentOn = (deviceId) => documents.get(deviceId) ?? sessionDocuments.get(deviceId)
    ?? (documents.has(deviceId) || sessionDocuments.has(deviceId) ? null : undefined);
  // Keeps the same object while nothing in it changed.
  const keep = (map, deviceId, document) => {
    if (!map.has(deviceId) || JSON.stringify(map.get(deviceId)) !== JSON.stringify(document)) map.set(deviceId, document);
  };
  const notifyDocument = (deviceId) => {
    for (const fn of [...documentSubs.get(deviceId) ?? []]) fn(documentOn(deviceId));
  };
  const watched = new Map(); // deviceId -> how many surfaces have it open
  const watchSubs = new Set();

  function notify(deviceId) {
    const entry = byDevice.get(deviceId) ?? null;
    for (const fn of deviceSubs.get(deviceId) ?? []) fn(entry);
    for (const fn of allSubs) fn(byDevice);
  }

  function setEntry(deviceId, entry) {
    byDevice = new Map(byDevice);
    byDevice.set(deviceId, entry);
    notify(deviceId);
  }

  // Armed from RECEIPT time (backdated only by a server replay's own
  // server-clock `ageMs`): staleness is how long WE have gone without
  // hearing from the device. The sender's own `ts`/`lastHeardAt` is on its
  // clock — a kiosk even 15s behind would otherwise be marked stale on
  // every heartbeat.
  function armStaleTimer(deviceId, remainingMs = timing.DEVICE_STALE_AFTER_MS) {
    const existing = staleTimers.get(deviceId);
    if (existing) clearTimeoutFn(existing);
    const delay = Math.max(0, remainingMs);
    staleTimers.set(deviceId, setTimeoutFn(() => {
      staleTimers.delete(deviceId);
      const entry = byDevice.get(deviceId);
      if (!entry || entry.isStale || entry.offline) return;
      mediaLog.wsStale({ topic: `device-state:${deviceId}`, deviceId });
      setEntry(deviceId, { ...entry, isStale: true });
    }, delay));
  }

  return {
    getAll: () => byDevice,
    getEntry: (deviceId) => byDevice.get(deviceId) ?? null,

    subscribeAll(fn) {
      allSubs.add(fn);
      return () => allSubs.delete(fn);
    },

    subscribeDevice(deviceId, fn) {
      if (!deviceSubs.has(deviceId)) deviceSubs.set(deviceId, new Set());
      deviceSubs.get(deviceId).add(fn);
      return () => deviceSubs.get(deviceId)?.delete(fn);
    },

    getDocument: documentOn,

    subscribeDocument(deviceId, fn) {
      if (!documentSubs.has(deviceId)) documentSubs.set(deviceId, new Set());
      documentSubs.get(deviceId).add(fn);
      return () => documentSubs.get(deviceId)?.delete(fn);
    },

    /** What an activity read says is open: a document, null for none, undefined when it may not be read. */
    receiveDocument(deviceId, document) {
      found(deviceId);
      if (document === undefined) {
        if (!documents.delete(deviceId)) return;
      } else {
        keep(documents, deviceId, document);
      }
      notifyDocument(deviceId);
    },

    /**
     * A read was lost (no answer, or a 5xx): the last document stands for a while. A session that says the document
     * too is the newer word, and takes over at once.
     */
    loseDocument(deviceId) {
      if (!documents.has(deviceId) || sessionDocuments.has(deviceId)) { this.receiveDocument(deviceId, undefined); return; }
      if (!losing.has(deviceId)) losing.set(deviceId, setTimeoutFn(() => this.receiveDocument(deviceId, undefined), LOST_DOCUMENT_MS));
    },

    /** Another viewer: nothing read for the last one stays. */
    forgetDocuments() {
      for (const deviceId of [...documents.keys()]) this.receiveDocument(deviceId, undefined);
    },

    /** A remote is open on this device: its activities are read without waiting for a turn. */
    watch(deviceId) {
      watched.set(deviceId, (watched.get(deviceId) ?? 0) + 1);
      for (const fn of [...watchSubs]) fn(deviceId);
      return () => {
        const left = watched.get(deviceId) - 1;
        if (left > 0) watched.set(deviceId, left);
        else watched.delete(deviceId);
      };
    },
    isWatched: (deviceId) => watched.has(deviceId),
    onWatch(fn) {
      watchSubs.add(fn);
      return () => watchSubs.delete(fn);
    },

    /** Ingest a DeviceStateBroadcast (§9.7). */
    receive({ deviceId, snapshot, reason, ts, identity, connected, lastHeardAt, staleAfterMs, ageMs }) {
      if (typeof deviceId !== 'string' || deviceId.length === 0) return;
      const prev = byDevice.get(deviceId) ?? {};
      const offline = reason === 'offline';
      // `receivedAt` is this observer's clock; every elapsed-silence
      // computation (stale timer, two-minute uncertainty) uses it.
      // `lastSeenAt` stays the sender's own timestamp, for display.
      // A server replay of a cached snapshot carries `ageMs` — how long ago
      // the device was last heard, measured wholly on the server's clock —
      // so it is backdated by that much rather than looking freshly heard.
      // A live message has no age: it was heard just now.
      const age = Number.isFinite(ageMs) ? Math.max(0, ageMs) : 0;
      const staleAfter = staleAfterMs ?? timing.DEVICE_STALE_AFTER_MS;
      const receivedAt = new Date(Date.now() - age).toISOString();
      const heardAt = lastHeardAt ?? ts ?? receivedAt;
      setEntry(deviceId, {
        // Mixed-version replay can carry an activity projection. Transport,
        // positions and seek intents all use recording seconds.
        snapshot: sourceSession(snapshot) ?? prev.snapshot ?? null,
        identity: identity ?? prev.identity ?? null,
        connected: connected ?? prev.connected ?? !offline,
        reason: reason ?? 'change',
        lastSeenAt: heardAt,
        receivedAt,
        // The screen's own stamp on this report (its clock), and whether it is
        // a server replay of a cached one. An intent compares the stamp with
        // its command's ack `appliedAt` (same clock) and never lets a replay
        // decide it (peek/intent.js).
        reportedAt: snapshot ? (ts ?? null) : (prev.reportedAt ?? null),
        replayed: snapshot ? Number.isFinite(ageMs) : (prev.replayed ?? false),
        isStale: !offline && age >= staleAfter,
        offline,
      });
      if (snapshot) {
        // A session with no block says nothing: the activity decides, and an
        // end is told once to whoever was following the session's document.
        const had = sessionDocuments.get(deviceId);
        const document = sessionDocumentOf(snapshot);
        if (document) keep(sessionDocuments, deviceId, document);
        else if (had) sessionDocuments.set(deviceId, null);
        if (document || had) notifyDocument(deviceId);
      }
      if (offline) {
        const t = staleTimers.get(deviceId);
        if (t) { clearTimeoutFn(t); staleTimers.delete(deviceId); }
      } else {
        armStaleTimer(deviceId, staleAfter - age);
      }
    },

    /** WS drop: every device's view is now stale until updates resume. */
    markAllStale({ exclude } = {}) {
      byDevice = new Map(
        [...byDevice.entries()].map(([id, e]) => [id, exclude?.(id, e) ? e : { ...e, isStale: true }])
      );
      for (const [deviceId] of byDevice) notify(deviceId);
      if (byDevice.size === 0) for (const fn of allSubs) fn(byDevice);
    },

    reset() {
      for (const t of staleTimers.values()) clearTimeoutFn(t);
      staleTimers.clear();
      for (const deviceId of [...losing.keys()]) found(deviceId);
      documents.clear();
      sessionDocuments.clear();
      byDevice = new Map();
      for (const fn of allSubs) fn(byDevice);
    },
  };
}

export default createFleetStore;
