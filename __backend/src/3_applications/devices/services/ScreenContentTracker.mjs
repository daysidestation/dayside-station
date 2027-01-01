// __backend/src/3_applications/devices/services/ScreenContentTracker.mjs
/**
 * ScreenContentTracker — per-device "is a real video playing" registry, fed by
 * `screen.presence` WS messages carrying a `playing` flag (true only for
 * non-art content; ArtMode/screensaver report playing:false). A heartbeat older
 * than the TTL is treated as not-playing (a crashed player tab stops beating).
 *
 * @module 3_applications/devices/services/ScreenContentTracker
 */
const DEFAULT_TTL_MS = 15000;

export class ScreenContentTracker {
  #devices; #clock; #ttlMs; #logger; #generations = new Map();

  constructor({ presenceGateway, clock = Date, ttlMs = DEFAULT_TTL_MS, logger = console } = {}) {
    if (!presenceGateway?.subscribeScreenPresence) throw new Error('ScreenContentTracker requires presenceGateway');
    this.#devices = new Map();   // deviceId -> { playing, lastSeen }
    this.#clock = clock;
    this.#ttlMs = ttlMs;
    this.#logger = logger;
    this.presenceGateway = presenceGateway;
  }

  start() {
    this.presenceGateway.subscribeScreenPresence((presence) => {
      // What the main screen of a device shows is what the device shows.
      for (const deviceId of presence.countsFor ?? [presence.deviceId]) this.record({ ...presence, deviceId });
    });
    this.presenceGateway.subscribeScreenDisconnections?.((clientId) => {
      for (const [deviceId, state] of this.#devices) if (state.clientId === clientId) this.#devices.delete(deviceId);
    });
    this.#logger.info?.('screen-content.started', { ttlMs: this.#ttlMs });
  }

  record(message) {
    if (!message?.deviceId) return;
    const previous = this.#devices.get(message.deviceId);
    const scene = message.scene;
    // Root and unregistered screensavers are expected during a wake. A named
    // art scene, media, other overlay, or legacy active frame is an owner.
    const owner = scene
      ? (scene.kind === 'home' || (scene.kind === 'art' && !scene.ref) ? null : JSON.stringify([scene.kind, scene.ref ?? null, scene.visitId ?? null]))
      : (message.active === true || message.playing === true ? 'legacy-active' : null);
    if (owner && owner !== previous?.owner) {
      this.#generations.set(message.deviceId, this.ownerGeneration(message.deviceId) + 1);
    }
    this.#devices.set(message.deviceId, {
      owner,
      clientId: message.clientId,
      scene: message.scene ?? null,
      active: message.active === true,
      playing: message.playing === true,
      lastSeen: this.#clock.now(),
    });
  }

  current(deviceId) {
    const d = this.#devices.get(deviceId);
    if (!d || this.#clock.now() - d.lastSeen > this.#ttlMs) return null;
    return {scene:d.scene, active:d.active, playing:d.playing, lastSeen:d.lastSeen};
  }

  /**
   * Whether the last report of a screen whose socket is still there was that nobody put anything on it: home, or art
   * that was not chosen. Such a screen reports once and is then quiet, so `current` forgets it. However old, this holds.
   */
  lastSaidIdle(deviceId) {
    const d = this.#devices.get(deviceId);
    return Boolean(d) && d.owner === null;
  }

  // Kept independently of heartbeat expiry and disconnect, so a short-lived
  // intervening owner cannot disappear from an in-flight admission decision.
  ownerGeneration(deviceId) { return this.#generations.get(deviceId) ?? 0; }

  isPlaying(deviceId) { return this.current(deviceId)?.playing === true; }
}

export default ScreenContentTracker;
