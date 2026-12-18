/**
 * StateGatesSupervisorPresenceSink: ISupervisorPresenceSink as the State Gates
 * claim `household.supervisor-home` (installed policy contract). One
 * open-ended assertion for the household, corrected in place with a strictly
 * increasing source revision. It carries no validUntil on purpose: the claim
 * is republished only on change, and a moving expiry would move the
 * validUntil of every decision that reads it.
 *
 * `observe(assertion)` is the composition root's authenticated State Gates
 * ingress, already bound to this publisher's principal and the household.
 *
 * @module location/adapters/StateGatesSupervisorPresenceSink
 */
import { ISupervisorPresenceSink } from '../application/ports/ISupervisorPresenceSink.mjs';

export const SUPERVISOR_PRESENCE_CLAIM = 'household.supervisor-home';
export const SUPERVISOR_PRESENCE_PERIOD = Object.freeze({ kind: 'interval', id: 'supervisor-presence', startsAt: 0, endsAt: null });

export class StateGatesSupervisorPresenceSink extends ISupervisorPresenceSink {
  #householdId; #observe; #revision = 0;

  /** @param {{householdId: string, observe: (assertion: Object) => Promise<unknown>}} deps */
  constructor({ householdId, observe }) {
    super();
    if (!householdId || typeof observe !== 'function') throw new TypeError('StateGatesSupervisorPresenceSink requires householdId and observe');
    this.#householdId = householdId;
    this.#observe = observe;
  }

  async publish({ home, observedAt }) {
    this.#revision = Math.max(Math.max(1, Math.trunc(observedAt)), this.#revision + 1);
    await this.#observe({
      assertionId: `supervisor-presence:${this.#householdId}`,
      claimTypeId: SUPERVISOR_PRESENCE_CLAIM,
      subject: { kind: 'household', id: this.#householdId },
      period: { ...SUPERVISOR_PRESENCE_PERIOD },
      value: home === true,
      sourceRevision: this.#revision,
      observedAt,
      validFrom: observedAt,
      evidenceRef: 'supervisor-presence',
    });
  }
}

export default StateGatesSupervisorPresenceSink;
