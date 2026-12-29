/**
 * IntakeRouteTable - in-memory record of where each phone's audio is routed.
 *
 * One entry per source id, kept until its session ends:
 *   screen    — the screen showing `intake:<id>` (null when none)
 *   settled   — auto-routing is done for this session (routed, skipped,
 *               failed, or moved/stopped by hand): never auto-route it again
 *   atBoot    — the session was already playing when the backend started
 *   generation — bumped by every hand Move/Stop (and new after an end), so
 *               an auto-route whose load was in flight meanwhile can tell
 *               it was overtaken
 *
 * Nothing is persisted: after a restart every live session counts as
 * present-at-boot and is left where it is.
 */
export class IntakeRouteTable {
  /** @type {Map<string, { screen: string|null, settled: boolean, atBoot: boolean, generation: number, target: string|null }>} */
  #entries = new Map();
  /** Generations are unique across entries, so a forgotten-then-new entry never matches an old one. */
  #seq = 0;

  #entry(sourceId) {
    let entry = this.#entries.get(sourceId);
    if (!entry) {
      entry = { screen: null, settled: false, atBoot: false, generation: ++this.#seq, target: null };
      this.#entries.set(sourceId, entry);
    }
    return entry;
  }

  /** @returns {string|null} */
  screenOf(sourceId) {
    return this.#entries.get(sourceId)?.screen ?? null;
  }

  setScreen(sourceId, screen) {
    this.#entry(sourceId).screen = screen ?? null;
  }

  isSettled(sourceId) {
    return this.#entries.get(sourceId)?.settled === true;
  }

  settle(sourceId) {
    this.#entry(sourceId).settled = true;
  }

  isAtBoot(sourceId) {
    return this.#entries.get(sourceId)?.atBoot === true;
  }

  markAtBoot(sourceId) {
    const entry = this.#entry(sourceId);
    entry.atBoot = true;
    entry.settled = true;
  }

  /** @returns {number} */
  generationOf(sourceId) {
    return this.#entry(sourceId).generation;
  }

  /**
   * A hand Move/Stop: any auto-route in flight is overtaken.
   * @param {string} sourceId
   * @param {string|null} [target] the screen a Move is loading (null for Stop)
   */
  bump(sourceId, target = null) {
    const entry = this.#entry(sourceId);
    entry.generation = ++this.#seq;
    entry.target = target;
  }

  /** @returns {string|null} the screen the latest hand Move asked for */
  targetOf(sourceId) {
    return this.#entries.get(sourceId)?.target ?? null;
  }

  /** The session ended: the next one starts clean. */
  forget(sourceId) {
    this.#entries.delete(sourceId);
  }
}

export default IntakeRouteTable;
