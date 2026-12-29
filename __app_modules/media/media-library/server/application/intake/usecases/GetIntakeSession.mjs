/**
 * GetIntakeSession use case — one source's session as a plain snapshot.
 *
 * Error policy: EntityNotFoundError when the source has no session
 * (router → 404).
 */

import { EntityNotFoundError } from '#domains/core/errors/index.mjs';

export class GetIntakeSession {
  /** @type {import('../IntakeSessionRegistry.mjs').IntakeSessionRegistry} */ #registry;
  /** @type {() => number} */ #clock;

  /**
   * @param {{ registry: import('../IntakeSessionRegistry.mjs').IntakeSessionRegistry, clock?: () => number }} deps
   */
  constructor({ registry, clock = () => Date.now() } = {}) {
    if (!registry) throw new Error('GetIntakeSession: registry required');
    this.#registry = registry;
    this.#clock = clock;
  }

  /**
   * @param {string} sourceId
   * @param {{ now?: number }} [input] epoch ms; defaults to the clock
   * @returns {object} IntakeSession snapshot
   */
  execute(sourceId, { now = this.#clock() } = {}) {
    const session = this.#registry.get(sourceId);
    if (!session) throw new EntityNotFoundError('IntakeSession', sourceId);
    return session.toSnapshot(now);
  }
}

export default GetIntakeSession;
