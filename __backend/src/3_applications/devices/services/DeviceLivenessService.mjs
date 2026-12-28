/**
 * DeviceLivenessService — tracks the latest known device-state snapshot per
 * device and synthesizes an `offline` broadcast when a device stops emitting
 * heartbeats.
 *
 * Subscribes to every `device-state:*` publish on the event bus via a
 * pattern subscriber. For each incoming broadcast:
 *   - updates the in-memory map (snapshot + lastSeenAt)
 *   - resets the silence timers (configurable)
 *   - if the device was previously offline or unsure and the incoming reason
 *     is `heartbeat`, synthesizes a `reason: 'initial'` broadcast so
 *     subscribers re-hydrate (and drop any "as of" label) without waiting
 *     for the next natural change.
 *
 * Silence is judged in two steps, so one stalled event loop is not a flap:
 *   - after `unsureAfterMs` (25s) it publishes the LAST snapshot unchanged
 *     with `reason: 'unsure'` once: "not heard lately; this is as of then".
 *     The device stays online and `lastSeenAt` is NOT touched, so a silent
 *     device never looks freshly sighted.
 *   - after `offlineTimeoutMs` (45s, 4.5 x the 10s hub heartbeat) it publishes
 *     a synthesized `reason: 'offline'` and flips the device to offline.
 * Unsure is only meaningful before offline: if the configured offline timeout
 * is not longer than the unsure threshold, unsure is disabled (it would
 * otherwise publish at or after offline).
 *
 * Boot grace: while the process is still booting the event loop stalls long
 * enough for heartbeats to miss the window, so no offline verdict is given
 * until a full window has passed since `ready()` (the server is listening).
 * A device heard from during the grace keeps `online: true`; a device never
 * heard from has no entry and is not online.
 *
 * @module applications/devices/services
 */

import { DeviceActivityService } from './DeviceActivityService.mjs';

const DEFAULT_UNSURE_AFTER_MS = 25000;
const DEFAULT_OFFLINE_TIMEOUT_MS = 45000;

/**
 * @typedef {Object} LivenessEntry
 * @property {Object} snapshot      Last known SessionSnapshot
 * @property {number} lastSeenAt    Epoch ms of last heartbeat
 * @property {boolean} online       Whether the device is currently considered online
 * @property {boolean} unsure       Whether an `unsure` publish is outstanding
 * @property {*} [timer]            Node timer handle
 */

export class DeviceLivenessService {
  /** DeviceScreens, for the devices with several. */
  #screens;
  #presenceGateway;
  #logger;
  #clock;
  #offlineTimeoutMs;
  #unsureAfterMs;
  #scheduler;
  #bootGraceMaxMs;
  #startedAt = 0;
  #readyAt = null;
  /** Devices whose verdict the boot grace is holding. @type {Set<string>} */
  #held = new Set();

  /** @type {Map<string, LivenessEntry>} */
  #entries = new Map();
  #unsubscribe = null;
  #started = false;

  /**
   * @param {Object} deps
   * @param {Object} deps.presenceGateway - Semantic device presence gateway
   * @param {Object} [deps.logger]
   * @param {Object} [deps.clock] - { now(): number } (defaults to Date)
   * @param {number} [deps.offlineTimeoutMs=45000]
   * @param {number} [deps.unsureAfterMs=25000] Silence before the last snapshot
   *   is re-published as `unsure`. Disabled (0) unless below the offline timeout.
   * @param {number} [deps.bootGraceMaxMs=0] Longest the boot grace holds
   *   verdicts when `ready()` is never called. 0 disables the grace.
   */
  constructor(deps = {}) {
    if (!deps.presenceGateway?.subscribeDeviceStates || !deps.presenceGateway?.publishDeviceState) {
      throw new TypeError('DeviceLivenessService requires presenceGateway');
    }
    if (!deps.scheduler?.after) throw new TypeError('DeviceLivenessService requires scheduler');
    this.#presenceGateway = deps.presenceGateway;
    this.#logger = deps.logger || console;
    this.#clock = deps.clock || Date;
    this.#scheduler = deps.scheduler;
    this.#screens = deps.screens ?? null;
    this.activityService = deps.activityService ?? new DeviceActivityService({
      clock:this.#clock, scheduler:this.#scheduler, canonicalize:deps.canonicalize,
      acceptsPublisher:deps.acceptsPublisher,
      capabilitiesFor:deps.capabilitiesFor, screens:deps.screens, screensFor:deps.screensFor, logger:this.#logger,
    });
    this.#offlineTimeoutMs =
      typeof deps.offlineTimeoutMs === 'number' && deps.offlineTimeoutMs > 0
        ? deps.offlineTimeoutMs
        : DEFAULT_OFFLINE_TIMEOUT_MS;
    const unsureAfter =
      typeof deps.unsureAfterMs === 'number' && deps.unsureAfterMs > 0
        ? deps.unsureAfterMs
        : DEFAULT_UNSURE_AFTER_MS;
    this.#unsureAfterMs = unsureAfter < this.#offlineTimeoutMs ? unsureAfter : 0;
    this.#bootGraceMaxMs = deps.bootGraceMaxMs > 0 ? deps.bootGraceMaxMs : 0;
  }

  /**
   * Boot is over. Verdicts held by the grace get one full window from now.
   * Idempotent.
   */
  ready() {
    if (this.#readyAt !== null) return;
    this.#readyAt = this.#clock.now();
    for (const deviceId of this.#held) {
      const entry = this.#entries.get(deviceId);
      entry.cancelOffline?.();
      entry.cancelUnsure?.();
      entry.cancelOffline = this.#armTimer(deviceId);
      entry.cancelUnsure = this.#armUnsure(deviceId);
    }
    this.#held.clear();
  }

  /**
   * Begin observing the bus. Idempotent.
   */
  start() {
    if (this.#started) return;
    this.#started = true;
    this.#startedAt = this.#clock.now();

    this.#logger.info?.('device-liveness.start', {
      offlineTimeoutMs: this.#offlineTimeoutMs,
      unsureAfterMs: this.#unsureAfterMs,
    });

    // Observe all semantic device-state changes through the presence gateway.
    if (typeof this.#presenceGateway.subscribeDeviceStates === 'function') {
      this.#unsubscribe = this.#presenceGateway.subscribeDeviceStates(
        (state) => this.#handleDeviceState(state), { everyScreen: true },
      );
    } else {
      this.#logger.warn?.('device-liveness.no_subscribe_pattern', {
        note: 'presence gateway subscription unavailable — liveness inactive',
      });
    }
  }

  /**
   * Stop observing the bus and clear pending offline timers. Idempotent.
   */
  stop() {
    if (!this.#started) return;
    this.#started = false;

    if (typeof this.#unsubscribe === 'function') {
      try { this.#unsubscribe(); } catch {
        // ignore
      }
      this.#unsubscribe = null;
    }

    for (const entry of this.#entries.values()) {
      if (entry.cancelOffline) {
        entry.cancelOffline();
        entry.cancelOffline = null;
      }
      entry.cancelUnsure?.();
      entry.cancelUnsure = null;
    }

    this.#logger.info?.('device-liveness.stop');
  }

  /**
   * Get the latest known snapshot for a device.
   *
   * @param {string} deviceId
   * @returns {null | { snapshot: Object, lastSeenAt: string, online: boolean }}
   */
  getLastSnapshot(deviceId) {
    const entry = this.#entries.get(deviceId);
    if (!entry) return null;
    return {
      snapshot: entry.snapshot,
      lastSeenAt: new Date(entry.lastSeenAt).toISOString(),
      online: entry.online,
    };
  }

  /**
   * Whether a device is currently considered online.
   * @param {string} deviceId
   * @returns {boolean}
   */
  isOnline(deviceId) {
    const entry = this.#entries.get(deviceId);
    return !!entry && entry.online === true;
  }

  /**
   * All device ids with a cached snapshot. Used by the event bus to replay
   * every known device-state to a wildcard ('*') subscriber — /media clients
   * subscribe via predicate filters that sync as '*', so per-topic replay
   * alone never reaches them and a fresh tab would show "Not reporting"
   * until the next live broadcast.
   * @returns {string[]}
   */
  knownDeviceIds() {
    return [...this.#entries.keys()].filter(id => !this.#screens?.isInside(id));
  }

  // ---------------------------------------------------------------------------
  // Private
  // ---------------------------------------------------------------------------

  /**
   * Process an incoming device-state broadcast.
   * @param {string} topic
   * @param {Object} payload
   * @private
   */
  #handleDeviceState(state) {
    if (!state || typeof state !== 'object') return;
    // Replay and offline events address the original transport. Activity
    // ingestion and playing counts resolve aliases independently.
    const { deviceId, reason, snapshot, topic } = state;
    if (!deviceId || typeof deviceId !== 'string') {
      this.#logger.debug?.('device-liveness.skip_no_device_id', { topic });
      return;
    }

    // Synthesized offline broadcasts re-enter this handler (pattern
    // subscribers fire on every publish). Don't treat them as a heartbeat.
    // `unsure` replays the last snapshot too: it is not a sighting.
    if (reason === 'offline' || reason === 'unsure') return;

    if (!snapshot || typeof snapshot !== 'object') {
      this.#logger.debug?.('device-liveness.skip_no_snapshot', { deviceId, reason });
      return;
    }

    try {
      // Heard once under the screen's address already; the device reads that record.
      if (!this.#screens?.mainOf(deviceId) || this.#screens.isInside(deviceId)) this.activityService.observeLegacy(state);
    } catch {
      this.#logger.warn?.('device-liveness.invalid-legacy-observation', { deviceId });
    }

    const prevEntry = this.#entries.get(deviceId);
    const wasOffline = !!prevEntry && prevEntry.online === false;
    const wasUnsure = !!prevEntry && prevEntry.online !== false && prevEntry.unsure === true;

    // Clear previous silence timers (if any) and arm fresh ones.
    prevEntry?.cancelOffline?.();
    prevEntry?.cancelUnsure?.();
    this.#held.delete(deviceId);

    const entry = {
      snapshot,
      lastSeenAt: this.#clock.now(),
      online: true,
      unsure: false,
      cancelOffline: null,
      cancelUnsure: null,
    };
    entry.cancelOffline = this.#armTimer(deviceId);
    entry.cancelUnsure = this.#armUnsure(deviceId);
    this.#entries.set(deviceId, entry);

    // Synthesize a `reason: 'initial'` broadcast when returning from offline
    // (or from unsure) via a heartbeat — gives subscribers a clean "back
    // online" signal, which is also what drops an "as of" label.
    if ((wasOffline || wasUnsure) && reason === 'heartbeat') {
      this.#logger.info?.('device-liveness.online', { deviceId, from: wasOffline ? 'offline' : 'unsure' });
      const ts = new Date(this.#clock.now()).toISOString();
      this.#safePublish({ deviceId, snapshot, reason: 'initial', ts });
    }
  }

  /**
   * Arm the offline timer for a device. Returns the timer handle.
   * @param {string} deviceId
   * @private
   */
  #armTimer(deviceId, delayMs = this.#offlineTimeoutMs) {
    return this.#scheduler.after(delayMs, () => {
      const entry = this.#entries.get(deviceId);
      if (!entry) return;

      const graceMs = this.#graceRemainingMs();
      if (graceMs > 0) {
        this.#held.add(deviceId);
        entry.cancelOffline = this.#armTimer(deviceId, graceMs);
        return;
      }
      this.#held.delete(deviceId);

      entry.online = false;
      entry.cancelOffline = null;
      entry.cancelUnsure?.();
      entry.cancelUnsure = null;

      this.#logger.warn?.('device-liveness.offline', {
        deviceId,
        sinceMs: this.#clock.now() - entry.lastSeenAt,
      });

      const ts = new Date(this.#clock.now()).toISOString();
      this.#safePublish({ deviceId, snapshot: entry.snapshot, reason: 'offline', ts });
    });
  }

  /**
   * Arm the unsure timer: once, after `unsureAfterMs` of silence, republish
   * the last snapshot unchanged as `unsure`. Never touches `lastSeenAt`.
   * Held by the boot grace like the offline verdict (ready() re-arms it).
   * @private
   */
  #armUnsure(deviceId) {
    if (!this.#unsureAfterMs) return null;
    return this.#scheduler.after(this.#unsureAfterMs, () => {
      const entry = this.#entries.get(deviceId);
      if (!entry || entry.online === false || entry.unsure) return;
      if (this.#graceRemainingMs(this.#unsureAfterMs) > 0) { this.#held.add(deviceId); return; }
      entry.unsure = true;
      entry.cancelUnsure = null;
      this.#logger.info?.('device-liveness.unsure', {
        deviceId,
        sinceMs: this.#clock.now() - entry.lastSeenAt,
      });
      // `ts` is when the device was last heard, so "as of" reads true;
      // `ageMs` (server clock) keeps clients from reading it as freshly heard.
      this.#safePublish({
        deviceId, snapshot: entry.snapshot, reason: 'unsure',
        ts: new Date(entry.lastSeenAt).toISOString(),
        ageMs: Math.max(0, this.#clock.now() - entry.lastSeenAt),
      });
    });
  }

  /** How much longer the boot grace holds an offline verdict. @private */
  #graceRemainingMs(windowMs = this.#offlineTimeoutMs) {
    if (!this.#bootGraceMaxMs) return 0;
    const end = this.#readyAt === null
      ? this.#startedAt + this.#bootGraceMaxMs
      : this.#readyAt + windowMs;
    return Math.max(0, end - this.#clock.now());
  }

  /**
   * Broadcast defensively — catch errors so a bad handler doesn't tear down
   * the service.
   * @private
   */
  #safePublish(state) {
    try {
      this.#presenceGateway.publishDeviceState(state);
    } catch (err) {
      this.#logger.error?.('device-liveness.broadcast_error', {
        deviceId: state.deviceId,
        error: err?.message,
      });
    }
  }
}

export default DeviceLivenessService;
