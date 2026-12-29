export const FITNESS_SESSION_ENDED_TOPIC = 'fitness.session.ended';

/**
 * A workout ended, or an ended one changed:
 * `{ sessionId, learnerIds, startMs?, endMs, finalized, eligibleAtMs?, householdId? }`
 * (built by `endedPayloadFor`, which says when each optional field is there).
 * Internal bus topic (publish only, no WebSocket): the economy settles the week
 * `startMs` falls in, at once when finalized and otherwise at `eligibleAtMs`.
 * The contract is in the business events reference page.
 */
export class FitnessSessionPublications {
  constructor({ eventBus }) { this.eventBus = eventBus; }
  ended(payload) { return this.eventBus?.publish?.(FITNESS_SESSION_ENDED_TOPIC, payload); }
}

export default FitnessSessionPublications;
