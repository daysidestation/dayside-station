/**
 * IntakeSessionRegistry - in-memory store of the live intake sessions.
 *
 * One IntakeSession per source id (the phone streaming to a hub). The
 * observer folds every poll into it through apply(); the read use cases list
 * it. Nothing here is persisted: a session only means something while the
 * phone is streaming.
 *
 * apply() result kinds:
 *   'started'    — no session before; this observation opened one
 *   'unchanged'  — nothing worth publishing (or nothing to start)
 *   'progressed' | 'changed' — see IntakeSession.observe
 *   'ended'      — the observation no longer names a track; session removed
 *
 * A malformed observation throws the domain's ValidationError and leaves the
 * stored session as it was; the caller decides whether to carry on.
 */

import { IntakeSession } from '../../domain/intake/entities/IntakeSession.mjs';

export class IntakeSessionRegistry {
  /** @type {Map<string, IntakeSession>} */ #sessions = new Map();

  /**
   * @param {string} sourceId
   * @returns {IntakeSession|null}
   */
  get(sourceId) {
    return this.#sessions.get(sourceId) ?? null;
  }

  /** @returns {IntakeSession[]} */
  list() {
    return [...this.#sessions.values()];
  }

  /**
   * Fold one observation into the source's session.
   * @param {string} sourceId
   * @param {string} sourceName
   * @param {object|null} observation
   * @returns {{ kind: 'started'|'unchanged'|'progressed'|'changed'|'ended', session: IntakeSession|null }}
   */
  apply(sourceId, sourceName, observation) {
    const current = this.#sessions.get(sourceId);
    if (!current) {
      const session = IntakeSession.fromObservation({ sourceId, sourceName, observation });
      if (!session) return { kind: 'unchanged', session: null };
      this.#sessions.set(sourceId, session);
      return { kind: 'started', session };
    }
    const result = current.observe(observation);
    if (result.kind === 'ended') this.#sessions.delete(sourceId);
    else this.#sessions.set(sourceId, result.session);
    return result;
  }

  /**
   * End the source's session (the phone disconnected or vanished).
   * @param {string} sourceId
   * @returns {{ kind: 'ended'|'unchanged', session: null }}
   */
  end(sourceId) {
    return this.#sessions.delete(sourceId)
      ? { kind: 'ended', session: null }
      : { kind: 'unchanged', session: null };
  }
}

export default IntakeSessionRegistry;
