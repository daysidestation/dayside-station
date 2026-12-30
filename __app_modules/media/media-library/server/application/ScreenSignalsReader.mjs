/**
 * ScreenSignalsReader — when each screen was last heard from and when it last
 * played, for the screen registry's lastSeen / lastPlayed (RQ-HOUSE-08).
 *
 *   fleet device-state   DeviceLivenessService: online now + last heartbeat
 *                        (in memory, since this process started)
 *   play ledger          newest playback start per device id (31 days back),
 *                        which survives restarts and covers browsers
 *
 * Browser announces are tracked by ScreenRegistryService itself.
 */
const DAY_MS = 24 * 60 * 60 * 1000;
const LOOKBACK_DAYS = 31;

export class ScreenSignalsReader {
  #liveness;
  #ledger;
  #clock;
  #logger;
  #capabilitiesOf;
  #leftAt;
  #lastGameWordsOf;

  constructor({ livenessService = null, playLedger = null, capabilitiesOf = null, leftAt = null, lastGameWordsOf = null, clock = Date, logger = console } = {}) {
    this.#capabilitiesOf = capabilitiesOf;
    this.#leftAt = leftAt;
    this.#lastGameWordsOf = lastGameWordsOf;
    this.#liveness = livenessService;
    this.#ledger = playLedger;
    this.#clock = clock;
    this.#logger = logger;
  }

  /** A screen that said it was going is off at once. Its last heartbeat would keep it listed until it ran out. */
  #hasLeft(screenId, entry) {
    const left = this.#leftAt?.(screenId) ?? null;
    return left !== null && !(Date.parse(entry.lastSeenAt) > left);
  }

  /** Each screen's newest play in the ledger. Rejects when the ledger cannot be read. @returns {Promise<Object<string, string>>} */
  async lastPlays() {
    if (!this.#ledger?.plays) throw new Error('No play ledger');
    const out = {};
    const from = new Date(this.#clock.now() - LOOKBACK_DAYS * DAY_MS).toISOString();
    for (const { deviceId, startedAt } of await this.#ledger.plays({ from, limit: 100000, nowEpoch: this.#clock.now() })) {
      const at = Date.parse(startedAt);
      if (deviceId && Number.isFinite(at) && !(at <= Date.parse(out[deviceId]))) out[deviceId] = startedAt;
    }
    return out;
  }

  /** @returns {Promise<Object<string, {lastSeen?:string, online?:boolean, lastPlayed?:string}>>} */
  async read() {
    const out = {};
    if (this.#liveness) {
      try {
        for (const screenId of this.#liveness.knownDeviceIds()) {
          const entry = this.#liveness.getLastSnapshot(screenId);
          if (!entry) continue;
          // A browser screen's id is already its registry id.
          const id = screenId.startsWith('browser:') ? screenId : `fleet:${screenId}`;
          out[id] = { ...(Number.isFinite(Date.parse(entry.lastSeenAt)) ? { lastSeen: entry.lastSeenAt } : {}), online: entry.online === true && !this.#hasLeft(screenId, entry) };
          // What its command handler said it takes (null when it said none): only said, never an empty set.
          const capabilities = this.#capabilitiesOf?.(screenId) ?? null;
          if (capabilities) out[id].capabilities = capabilities;
          // Also of a screen that is off: it can be switched on for a game.
          const games = this.#lastGameWordsOf?.(screenId) ?? null;
          if (games) out[id].games = games;
        }
      } catch (error) {
        this.#logger.warn?.('media.screens.liveness_read_failed', { error: error.message });
      }
    }
    if (this.#ledger?.plays) {
      try {
        for (const [id, lastPlayed] of Object.entries(await this.lastPlays())) out[id] = { ...(out[id] || {}), lastPlayed };
      } catch (error) {
        this.#logger.warn?.('media.screens.ledger_read_failed', { error: error.message });
      }
    }
    return out;
  }
}

export default ScreenSignalsReader;
