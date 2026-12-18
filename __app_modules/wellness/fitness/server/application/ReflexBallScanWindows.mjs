const MAX_WINDOWS = 16;
const CLIENT_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/;

/**
 * Reflex Ball's pick windows. While a screen shows the game's player picker
 * (who, roster, ready), a recognised fingerprint is the way to pick a player,
 * so the identity relay must not count it as a failed scan toward the abuse
 * lockdown (a recognised person holding no lock otherwise counts). The screen
 * opens a window and refreshes it while the picker shows; it lapses on its own
 * after `ttlMs` if the screen goes away without closing it. Registered on the
 * relay through onMatched, as the reward scan intents are.
 *
 * A grown-up is picked too: while a window is open the relay asks isOpen()
 * and turns a recognised admin into a one-touch pick with no admin power (no
 * confirm pair, no emergency). The screen closes its window before it asks
 * for a grown-up's authority (its unlock prompt), so that scan is a real one.
 */
export class ReflexBallScanWindows {
  #clock; #logger; #ttlMs;
  #windows = new Map(); // clientId -> { householdId, expiresAt }

  constructor({ clock = { now: () => Date.now() }, logger = null, ttlMs = 90_000 } = {}) {
    this.#clock = clock;
    this.#logger = logger;
    this.#ttlMs = ttlMs;
  }

  get size() { return this.#windows.size; }

  #prune() {
    const now = this.#clock.now();
    for (const [id, w] of this.#windows) if (now > w.expiresAt) this.#windows.delete(id);
  }

  static validClientId(clientId) { return typeof clientId === 'string' && CLIENT_ID.test(clientId); }

  open({ clientId, householdId = null }) {
    if (!ReflexBallScanWindows.validClientId(clientId)) return null;
    this.#prune();
    this.#windows.delete(clientId); // re-insert: Map order stays oldest-first
    const expiresAt = this.#clock.now() + this.#ttlMs;
    this.#windows.set(clientId, { householdId, expiresAt });
    while (this.#windows.size > MAX_WINDOWS) this.#windows.delete(this.#windows.keys().next().value);
    return { expiresAt };
  }

  close({ clientId }) {
    return this.#windows.delete(clientId);
  }

  /** Relay hook: is any player picker open right now? */
  isOpen() {
    this.#prune();
    return this.#windows.size > 0;
  }

  /** Relay hook: true when this recognised scan is an expected pick. */
  onMatched({ userId, admin = false } = {}) {
    this.#prune();
    if (admin || !userId || !this.#windows.size) return false;
    this.#logger?.info?.('fitness.reflex_ball.scan.expected', { userId, windows: this.#windows.size });
    return true;
  }
}
