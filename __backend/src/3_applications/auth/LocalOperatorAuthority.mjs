import { ApplicationError } from '#apps/common/errors/ApplicationError.mjs';
import { isAccessIdentifier } from '#domains/access/value-objects/Membership.mjs';
import { DomainInvariantError, EntityNotFoundError } from '#domains/core/errors/index.mjs';

const enrollmentLifetimeMs = 15 * 60 * 1000;
const unauthorized = () => new ApplicationError('Local operator proof required', { code: 'unauthenticated' });
const invalidBootstrap = () => new ApplicationError('Enrollment claim unavailable', { code: 'invalid_bootstrap' });

export class LocalOperatorAuthority {
  #queued = Promise.resolve();

  constructor({ verifyOperator, rotateOperator, store, secrets, clock, findDesignatedOwner, inspect }) {
    Object.assign(this, { verifyOperator, rotateOperator, store, secrets, clock, findDesignatedOwner, inspect });
  }

  #serialize(operation) {
    const result = this.#queued.then(operation);
    this.#queued = result.catch(() => {});
    return result;
  }

  async #requireOperator(proof) {
    const operator = await this.verifyOperator(proof);
    if (!operator) throw unauthorized();
    return operator;
  }

  #requireOwner({ householdId, personId }) {
    const owner = isAccessIdentifier(householdId) && isAccessIdentifier(personId)
      ? this.findDesignatedOwner(householdId, personId) : null;
    if (!owner) throw new EntityNotFoundError('Designated owner', personId);
    return owner;
  }

  async preflight(proof) {
    await this.#requireOperator(proof);
    return this.inspect();
  }

  confirmAdult(target, proof) {
    return this.#serialize(async () => {
      const { keyVersion } = await this.#requireOperator(proof);
      const owner = this.#requireOwner(target);
      if (owner.ageClass === 'child' || owner.ageClass === 'teen') {
        throw new DomainInvariantError('An eligible adult is required for this role', { code: 'adult_required' });
      }
      const { householdId, personId } = target;
      const previous = this.store.read(householdId, personId);
      const confirmation = { confirmedAt: this.clock(), keyVersion };
      this.store.write(householdId, personId, { ...previous, confirmation });
      return { householdId, personId, ...confirmation };
    });
  }

  bootstrapOwner(target, proof) {
    return this.#serialize(async () => {
      const operator = await this.#requireOperator(proof);
      const owner = this.#requireOwner(target);
      const { householdId, personId } = target;
      const previous = this.store.read(householdId, personId);
      if (owner.hasPassword || previous?.consumedAt != null) {
        throw new ApplicationError('Owner enrollment already completed', { code: 'bootstrap_consumed' });
      }
      if (owner.ageClass !== 'adult' && !(owner.ageClass === 'unknown' && previous?.confirmation)) {
        throw new DomainInvariantError('An eligible adult is required for enrollment', { code: 'adult_required' });
      }
      const secret = this.secrets.issue();
      const secretDigest = await this.secrets.digest(secret);
      const expiresAt = this.clock() + enrollmentLifetimeMs;
      await this.rotateOperator(operator);
      const enrollmentId = `bootstrap-${operator.keyVersion}-${expiresAt}`;
      this.store.write(householdId, personId, {
        ...previous, keyVersion: operator.keyVersion, enrollmentId, secretDigest, expiresAt, consumedAt: null,
      });
      return { householdId, personId, secret, expiresAt };
    });
  }

  consumeBootstrap({ householdId, personId, secret }, establish = null) {
    return this.#serialize(async () => {
      if (!isAccessIdentifier(householdId) || !isAccessIdentifier(personId) || typeof secret !== 'string' || !secret) {
        throw invalidBootstrap();
      }
      const claim = this.store.read(householdId, personId);
      if (claim?.consumedAt != null) throw new ApplicationError('Enrollment claim already used', { code: 'bootstrap_consumed' });
      if (!claim?.secretDigest || !await this.secrets.verify(secret, claim.secretDigest) || claim.expiresAt <= this.clock()) {
        throw invalidBootstrap();
      }
      const owner = this.#requireOwner({ householdId, personId });
      if (owner.ageClass !== 'adult' && !(owner.ageClass === 'unknown' && claim.confirmation)) throw invalidBootstrap();
      const result = establish ? await establish(claim.enrollmentId) : null;
      const consumedAt = this.clock();
      this.store.write(householdId, personId, { ...claim, secretDigest: null, consumedAt });
      return result ?? { householdId, personId, consumedAt };
    });
  }
}
