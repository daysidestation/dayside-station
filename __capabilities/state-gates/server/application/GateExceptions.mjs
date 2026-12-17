import { randomUUID } from 'node:crypto';

const present = value => typeof value === 'string' && value.trim().length > 0;
const denied = Object.freeze({ effect: 'deny', reason: 'gate_closed' });

// Process-local grants deliberately disappear on restart. The resolver and
// issuer authorizer are trusted server ports, never request parameters.
export class GateExceptions {
  #active = new Map();
  #expiryTimer;

  constructor({ now = Date.now, logger = console, authorizeIssuer }) {
    Object.assign(this, { now, logger, authorizeIssuer });
  }

  #record(event, grant) {
    const { reason, ...metadata } = grant;
    this.logger.info?.('state-gates.exception.' + event, metadata);
  }

  dispose() {
    clearTimeout(this.#expiryTimer);
    this.#active.clear();
  }

  #scheduleExpiry() {
    clearTimeout(this.#expiryTimer);
    if (!this.#active.size) return;
    const next = Math.min(...Array.from(this.#active.values(), grant => grant.expiresAt));
    this.#expiryTimer = setTimeout(() => {
      this.#expire();
      this.#scheduleExpiry();
    }, Math.min(2_147_000_000, Math.max(1, next - this.now())));
    this.#expiryTimer.unref?.();
  }

  #expire() {
    for (const [id, grant] of this.#active) {
      if (grant.expiresAt <= this.now()) {
        this.#active.delete(id);
        this.#record('expire', grant);
      }
    }
  }

  async issueException({ dependentId, hostId, gateHouseholdId = hostId, gateId, action,
    issuer, reason, expiresAt, operationId = null, ctx }) {
    const grant = Object.freeze({ dependentId, hostId, gateHouseholdId, gateId, action,
      issuer, reason, expiresAt, operationId, exceptionId: randomUUID() });
    if (![dependentId, hostId, gateHouseholdId, gateId, action, issuer, reason].every(present)
      || issuer === dependentId || (operationId !== null && !present(operationId))
      || !Number.isFinite(expiresAt) || expiresAt <= this.now() || !this.authorizeIssuer) {
      throw new Error('Invalid gate exception');
    }
    await this.authorizeIssuer({ ...grant, ctx }, () => {
      this.#expire();
      if (expiresAt <= this.now()) return;
      this.#record('issue', grant);
      this.#active.set(grant.exceptionId, grant);
      this.#scheduleExpiry();
    });
    if (!this.#active.has(grant.exceptionId)) throw new Error('Gate exception refused');
    return grant.exceptionId;
  }

  revoke(id, issuer) {
    this.#expire();
    const grant = this.#active.get(id);
    if (!grant || grant.issuer !== issuer) return false;
    this.#active.delete(id);
    this.#record('revoke', grant);
    return true;
  }

  evaluator(resolve) {
    return { check: async input => {
      const resolved = await resolve(input);
      if (!resolved) return denied;
      const { dependentId, hostId, closedGates, validUntil } = resolved;
      if (![dependentId, hostId].every(present) || !Array.isArray(closedGates)) return denied;
      this.#expire();
      const selected = new Set();
      for (const { gateHouseholdId, gateId } of closedGates) {
        const grant = [...this.#active.values()].find(item =>
          item.dependentId === dependentId && item.hostId === hostId && item.action === input.action.id
          && item.gateHouseholdId === gateHouseholdId && item.gateId === gateId
          && (item.operationId === null || item.operationId === input.operationId));
        if (!grant) return denied;
        selected.add(grant);
      }
      if (!selected.size) return { effect: 'allow', reason: 'gates_open', validUntil };
      return {
        effect: 'allow', reason: 'gate_exception',
        validUntil: Math.min(validUntil ?? Infinity, ...Array.from(selected, grant => grant.expiresAt)),
        consume: () => {
          this.#expire();
          for (const grant of selected) if (!this.#active.has(grant.exceptionId)) return false;
          for (const grant of selected) {
            if (grant.operationId !== null) this.#active.delete(grant.exceptionId);
            this.#record('use', grant);
          }
          return true;
        },
      };
    } };
  }
}
