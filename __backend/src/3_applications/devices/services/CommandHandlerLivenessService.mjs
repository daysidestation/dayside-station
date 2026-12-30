/**
 * CommandHandlerLivenessService — tracks per-device freshness of frontend
 * command handlers (the `useCommandAckPublisher` mount).
 *
 * Two semantic activity signals are observed through the presence gateway:
 *
 *   1. `topic: 'device-ack'` — definitive proof a handler ran in response
 *      to a queue/playback/seek/etc. command.
 *   2. `topic: 'command-handler-presence:<deviceId>'` — periodic heartbeat
 *      from the publisher (mounted/unmount edge events too). `online: false`
 *      immediately marks the device stale (page unmount).
 *
 * Used by WakeAndLoadService (Task 8) to gate the WS-first warm-switch path:
 * a non-zero subscriber count plus a fresh ack/presence (≤30s) means a
 * handler is alive and will ack a new queue command. Subscriber count
 * alone is the canonical "stale subscriber" — the WS connection is alive
 * but useScreenCommands/useCommandAckPublisher aren't mounted.
 *
 * The dispatcher closure is registered exactly once in the constructor;
 * start()/stop() are flag flips and the dispatcher returns early when stopped.
 *
 * @module applications/devices/services
 */

const DEFAULT_FRESHNESS_MS = 30_000;

export class CommandHandlerLivenessService {
  #presenceGateway;
  #logger;
  #clock;
  #freshnessMs;
  #lastSeenAt = new Map();
  #capabilities = new Map();
  #gameWords = new Map();
  #leftAt = new Map();
  #dispatch;
  #placeOf;
  #started = false;
  #startedAt = 0;

  constructor(deps = {}) {
    if (typeof deps.presenceGateway?.subscribeHandlerActivity !== 'function') {
      throw new TypeError('CommandHandlerLivenessService requires presenceGateway');
    }
    this.#presenceGateway = deps.presenceGateway;
    this.#logger = deps.logger || console;
    this.#clock = deps.clock || Date;
    // A device with several screens is asked about by its main one (DeviceScreens.placeOf), also just after a change.
    this.#placeOf = deps.placeOf ?? (id => id);
    this.#freshnessMs = typeof deps.freshnessMs === 'number' && deps.freshnessMs > 0
      ? deps.freshnessMs
      : DEFAULT_FRESHNESS_MS;

    // Register the inbound-message dispatcher once, here.
    // start()/stop() are flag flips; the dispatcher gates itself on #started.
    this.#dispatch = (activity) => this.#handleActivity(activity);
    this.#presenceGateway.subscribeHandlerActivity(this.#dispatch);
  }

  #handleActivity(activity) {
    if (!this.#started) return;
    if (activity?.kind === 'presence') {
      const { deviceId } = activity;
      if (!deviceId) return;
      if (activity.online === false) {
        this.#lastSeenAt.delete(deviceId);
        this.#capabilities.delete(deviceId);
        this.#leftAt.set(deviceId, this.#clock.now());
        this.#logger.debug?.('command-handler-liveness.offline', { deviceId });
      } else {
        this.#lastSeenAt.set(deviceId, this.#clock.now());
        this.#leftAt.delete(deviceId);
        // The latest frame wins: one without capabilities (an older receiver) means unknown, not "as before".
        if (activity.capabilities) this.#capabilities.set(deviceId, activity.capabilities);
        else this.#capabilities.delete(deviceId);
        if (activity.capabilities?.games) this.#gameWords.set(deviceId, activity.capabilities.games);
        else this.#gameWords.delete(deviceId);
        this.#logger.debug?.('command-handler-liveness.presence', { deviceId });
      }
      return;
    }

    if (activity?.kind === 'ack') {
      const deviceId = activity.deviceId;
      if (!deviceId) return;
      this.#lastSeenAt.set(deviceId, this.#clock.now());
      this.#leftAt.delete(deviceId);
      this.#logger.debug?.('command-handler-liveness.ack', {
        deviceId, commandId: activity.commandId,
      });
    }
  }

  start() {
    if (this.#started) return;
    this.#started = true;
    this.#startedAt = this.#clock.now();
    this.#logger.info?.('command-handler-liveness.start', { freshnessMs: this.#freshnessMs });
  }

  stop() {
    if (!this.#started) return;
    this.#started = false;
    this.#lastSeenAt.clear();
    this.#capabilities.clear();
    this.#gameWords.clear();
    this.#leftAt.clear();
    this.#logger.info?.('command-handler-liveness.stop');
  }

  isFresh(deviceId, windowMs) {
    const ts = this.#lastSeenAt.get(this.#placeOf(deviceId));
    if (!ts) return false;
    const limit = typeof windowMs === 'number' && windowMs > 0 ? windowMs : this.#freshnessMs;
    return (this.#clock.now() - ts) <= limit;
  }

  /**
   * What the device's command handler said it takes (presence frame `capabilities`), or null when it said none
   * or is not fresh. Never an empty set.
   * @returns {{transport: string[], queue: string[], config: string[], input: string[], load: string[], reading: string[], games: string[]}|null}
   */
  capabilitiesOf(deviceId) {
    return this.isFresh(deviceId) ? (this.#capabilities.get(this.#placeOf(deviceId)) ?? null) : null;
  }

  /**
   * The games the device said it runs in its last frame (`<system>:<runtime>`), also when it is off now: a game can
   * be sent to a screen that has to be switched on first. Null when it said none since this server started.
   * @returns {string[]|null}
   */
  lastGameWordsOf(deviceId) {
    return this.#gameWords.get(this.#placeOf(deviceId)) ?? null;
  }

  /** When the device said it was going (epoch ms), or null when it did not or has come back since. */
  leftAt(deviceId) {
    return this.#leftAt.get(this.#placeOf(deviceId)) ?? null;
  }

  /**
   * True once the tracker has run a full freshness window. Right after a backend restart no heartbeat has
   * arrived yet, so "not fresh" proves nothing: callers that refuse on staleness wait for this.
   */
  isWarm() {
    return this.#started && (this.#clock.now() - this.#startedAt) > this.#freshnessMs;
  }

  snapshot() {
    return Object.freeze(Object.fromEntries(this.#lastSeenAt));
  }
}

export default CommandHandlerLivenessService;
