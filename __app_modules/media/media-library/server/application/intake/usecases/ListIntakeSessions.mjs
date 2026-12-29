/**
 * ListIntakeSessions use case — every phone currently streaming to a hub,
 * as plain snapshots with the position projected to `now`.
 */

export class ListIntakeSessions {
  /** @type {import('../IntakeSessionRegistry.mjs').IntakeSessionRegistry} */ #registry;
  /** @type {() => number} */ #clock;

  /**
   * @param {{ registry: import('../IntakeSessionRegistry.mjs').IntakeSessionRegistry, clock?: () => number }} deps
   */
  constructor({ registry, clock = () => Date.now() } = {}) {
    if (!registry) throw new Error('ListIntakeSessions: registry required');
    this.#registry = registry;
    this.#clock = clock;
  }

  /**
   * @param {{ now?: number }} [input] epoch ms; defaults to the clock
   * @returns {object[]} IntakeSession snapshots
   */
  execute({ now = this.#clock() } = {}) {
    return this.#registry.list().map((session) => session.toSnapshot(now));
  }
}

export default ListIntakeSessions;
