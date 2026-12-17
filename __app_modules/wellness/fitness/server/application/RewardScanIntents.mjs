import { randomUUID } from 'node:crypto';

const MAX_INTENTS = 64;

/**
 * Server-side proof that a child scanned their fingerprint before a reward
 * claim. The browser's word is not enough: the identity relay's recognised
 * scans (onMatched) verify an open intent, and the claim consumes it once.
 */
export class RewardScanIntents {
  #clock; #logger; #ttlMs; #verifiedTtlMs;
  #intents = new Map(); // `${householdId}:${childId}` -> intent

  constructor({ clock, logger, ttlMs = 60_000, verifiedTtlMs = 120_000 }) {
    this.#clock = clock;
    this.#logger = logger;
    this.#ttlMs = ttlMs;
    this.#verifiedTtlMs = verifiedTtlMs;
  }

  #prune() {
    const now = this.#clock.now();
    for (const [key, i] of this.#intents) {
      const dead = i.verifiedAt == null ? now > i.expiresAt : now - i.verifiedAt > this.#verifiedTtlMs;
      if (dead) this.#intents.delete(key);
    }
  }

  open({ householdId, childId }) {
    this.#prune();
    const key = `${householdId}:${childId}`;
    this.#intents.delete(key); // re-insert so Map order stays oldest-first
    const expiresAt = this.#clock.now() + this.#ttlMs;
    const intentId = randomUUID();
    this.#intents.set(key, { intentId, childId, expiresAt, verifiedAt: null });
    while (this.#intents.size > MAX_INTENTS) this.#intents.delete(this.#intents.keys().next().value);
    return { intentId, expiresAt };
  }

  onMatched({ userId, at }) {
    this.#prune();
    let mine = false;
    const others = [];
    for (const i of this.#intents.values()) {
      if (i.childId === userId) {
        mine = true;
        if (i.verifiedAt == null) {
          i.verifiedAt = at ?? this.#clock.now();
          this.#logger?.info?.('fitness.reward_episode.scan_verified', { childId: userId });
        }
      } else others.push(i.childId);
    }
    if (mine) return true;
    if (others.length) {
      this.#logger?.warn?.('fitness.reward_episode.scan_wrong_child', { expected: others, scanned: userId });
      return true;
    }
    return false;
  }

  consume({ intentId, childId }) {
    this.#prune();
    for (const [key, i] of this.#intents) {
      if (i.intentId !== intentId) continue;
      if (i.childId !== childId || i.verifiedAt == null) return false;
      this.#intents.delete(key);
      return true;
    }
    return false;
  }
}
