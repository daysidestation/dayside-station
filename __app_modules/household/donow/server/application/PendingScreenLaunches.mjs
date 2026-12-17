import { scheduleTimeout } from '#system/scheduling/timeout.mjs';

/**
 * PendingScreenLaunches — the last launch sent to a screen that the screen has
 * not yet said it received.
 *
 * A launch rides a WS broadcast, and a broadcast is fire-and-forget: a screen
 * whose socket is dead at that moment never sees it, and nothing re-sends it.
 * On 2026-12-16 a card tap sent "open gratitude" to the Portal while the panel
 * was dark with a socket killed by a restart. The tap itself woke the panel, it
 * reconnected six seconds later, and the launch was gone — it showed the
 * keypad. The retap was then swallowed by the 30 s trigger debounce, because
 * the first tap had "succeeded".
 *
 * So each launch is kept here, by screen, until the screen ACKs it or it goes
 * stale (`ttlMs`). A screen that (re)connects asks for its pending launch and
 * opens it; the card handler can wait briefly for the ACK and, when none comes,
 * release the debounce so a retap goes through.
 *
 * One launch per screen: a newer launch replaces an older unacknowledged one —
 * the child's latest tap is the one they are waiting for. In memory on
 * purpose: a launch is only worth replaying for a minute or so, and a restart
 * that loses it is the same restart that a reconnecting screen recovers from by
 * the child tapping again (which the released debounce now lets through).
 */
export class PendingScreenLaunches {
  #ttlMs;
  #clock;
  #newId;
  /** @type {Map<string, {launchId: string, learnerId: string, target: object, at: number, acked: boolean}>} */
  #byScreen = new Map();
  /** @type {Set<{screenId: string, learnerId: string, since: number, resolve: Function}>} */
  #waiters = new Set();

  /**
   * @param {object} [opts]
   * @param {number} [opts.ttlMs=90000] how long an unacknowledged launch stays replayable
   * @param {() => number} [opts.clock] epoch ms
   * @param {() => string} [opts.newId]
   */
  constructor({ ttlMs = 90_000, clock = () => Date.now(), newId = defaultId } = {}) {
    this.#ttlMs = ttlMs;
    this.#clock = clock;
    this.#newId = newId;
  }

  /** Remember a launch just sent to `screenId`. @returns {string} launchId */
  record({ screenId, learnerId, target }) {
    const launchId = this.#newId();
    this.#byScreen.set(screenId, { launchId, learnerId, target, at: this.#clock(), acked: false });
    return launchId;
  }

  /** The screen's unacknowledged, still-fresh launch, or null. */
  pending(screenId) {
    const entry = this.#byScreen.get(screenId);
    if (!entry || entry.acked) return null;
    if (this.#clock() - entry.at > this.#ttlMs) { this.#byScreen.delete(screenId); return null; }
    return { launchId: entry.launchId, learnerId: entry.learnerId, target: entry.target, at: entry.at };
  }

  /**
   * The screen says it received `launchId`. A stale or superseded id is not an
   * error (the screen may ACK the WS copy and the replayed copy both).
   * @returns {boolean} whether it acknowledged the current pending launch
   */
  acknowledge({ screenId, launchId }) {
    const entry = this.#byScreen.get(screenId);
    if (!entry || entry.launchId !== launchId || entry.acked) return false;
    entry.acked = true;
    for (const w of [...this.#waiters]) {
      if (w.screenId === screenId && w.learnerId === entry.learnerId && entry.at >= w.since) {
        this.#waiters.delete(w);
        w.resolve(true);
      }
    }
    return true;
  }

  /**
   * Resolves true once a launch for `learnerId` recorded at/after `since` is
   * ACKed on `screenId`, false after `timeoutMs`, and null at once when no such
   * launch was sent to this screen (the tap launched something elsewhere).
   * Never rejects.
   */
  awaitAcknowledgement({ screenId, learnerId, since, timeoutMs }) {
    const entry = this.#byScreen.get(screenId);
    if (!entry || entry.learnerId !== learnerId || entry.at < since) return Promise.resolve(null);
    if (entry.acked) return Promise.resolve(true);
    return new Promise((resolve) => {
      const waiter = { screenId, learnerId, since, resolve };
      this.#waiters.add(waiter);
      scheduleTimeout(() => {
        if (this.#waiters.delete(waiter)) resolve(false);
      }, Math.max(0, timeoutMs));
    });
  }
}

function defaultId() {
  return `launch-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export default PendingScreenLaunches;
