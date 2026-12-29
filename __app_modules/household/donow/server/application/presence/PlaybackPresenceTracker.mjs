/**
 * PlaybackPresenceTracker: the "is something playing on THIS screen" half of
 * living-room-tv soft occupancy (spec §5.1 "livingroom-tv").
 *
 * It answers for one screen, named by `deviceId`, from two sources:
 *
 *   1. `screenActivity.isPlaying(deviceId)`: the per-device activity snapshot
 *      the screens themselves report (composition passes the screen content
 *      tracker). This is the source that works today.
 *   2. The playback activity stream (`playback.log`). That topic is shared by
 *      every player in the house (the living room, video lessons on the piano
 *      tablet, the garage fitness player), and its payload carries no screen
 *      identity today. An event counts only when the `match` predicate accepts
 *      it, and the default accepts only a payload whose `deviceId` equals this
 *      tracker's `deviceId`. An event with no screen identity is ignored, so
 *      playback somewhere else can never make this screen look busy. The
 *      unscoped topic itself is unchanged and still serves observers that
 *      count playback across the house.
 *
 * Freshness: activity seen within `freshMs` (default 2 min) means "playing
 * recently". The snapshot is read when `playingRecently()` is called, so the
 * window is measured from the last call that saw the screen playing.
 *
 * This tracker deliberately does NOT expose `occupancy()`. Per spec §5.1,
 * living-room-tv occupancy also needs the TV power sensor. Composing the two
 * is the living-room surface adapter's job; this class only answers the
 * playback half via `playingRecently()`.
 */
export class PlaybackPresenceTracker {
  #clock;
  #freshMs;
  #match;
  #deviceId;
  #screenActivity;
  #lastSeenAt = null;
  #unsubscribe;
  #logger;

  /**
   * @param {Object} config
   * @param {Object} config.activitySource - `{ observePlaybackActivity(handler): unsubscribe }`.
   * @param {string} [config.deviceId] - The screen this tracker answers for.
   *   Without it nothing is accepted and `playingRecently()` stays false.
   * @param {{isPlaying: (deviceId: string) => boolean}} [config.screenActivity] -
   *   Per-device activity snapshot. Optional; when it throws, so does
   *   `playingRecently()`, and the caller decides what an unreadable source means.
   * @param {Function} [config.clock] - `() => Date`, overridable for tests.
   * @param {number} [config.freshMs=120000] - Freshness window (spec §5.1: 2 minutes).
   * @param {Function} [config.match] - `(payload) => boolean`; only matching
   *   stream payloads refresh recency. Defaults to "the payload names this
   *   tracker's `deviceId`".
   * @param {Object} [config.logger]
   */
  constructor({
    activitySource, deviceId = null, screenActivity = null,
    clock = () => new Date(), freshMs = 2 * 60_000, match, logger,
  } = {}) {
    if (!activitySource || typeof activitySource.observePlaybackActivity !== 'function') {
      throw new Error('PlaybackPresenceTracker requires activitySource');
    }
    this.#clock = clock;
    this.#freshMs = freshMs;
    this.#deviceId = deviceId || null;
    this.#screenActivity = typeof screenActivity?.isPlaying === 'function' ? screenActivity : null;
    this.#match = typeof match === 'function'
      ? match
      : (payload) => this.#deviceId != null && payload?.deviceId === this.#deviceId;
    this.#logger = logger || null;
    this.#unsubscribe = activitySource.observePlaybackActivity((payload) => this.#onPlaybackLog(payload));
  }

  #onPlaybackLog(payload) {
    if (!this.#match(payload)) return;
    this.#lastSeenAt = this.#nowMs();
    this.#logger?.debug?.('donow.presence.playback.observed', { contentId: payload?.contentId });
  }

  /**
   * @returns {boolean} Whether this screen was seen playing within freshMs.
   * @throws when the screen activity source cannot be read
   */
  playingRecently() {
    if (this.#screenActivity && this.#deviceId != null && this.#screenActivity.isPlaying(this.#deviceId) === true) {
      this.#lastSeenAt = this.#nowMs();
      return true;
    }
    if (this.#lastSeenAt == null) return false;
    return this.#nowMs() - this.#lastSeenAt <= this.#freshMs;
  }

  /** Stop observing activity. Safe to call more than once. */
  stop() {
    this.#unsubscribe?.();
    this.#unsubscribe = null;
  }

  #nowMs() {
    const now = this.#clock();
    return now instanceof Date ? now.getTime() : Number(now);
  }
}

export default PlaybackPresenceTracker;
