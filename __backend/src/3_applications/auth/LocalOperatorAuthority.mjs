import { ApplicationError } from '#apps/common/errors/ApplicationError.mjs';
import { isAccessIdentifier } from '#domains/access/value-objects/Membership.mjs';
import { DomainInvariantError, EntityNotFoundError } from '#domains/core/errors/index.mjs';

const enrollmentLifetimeMs = 15 * 60 * 1000;
const unauthorized = () => new ApplicationError('Local operator proof required', { code: 'unauthenticated' });
const invalidBootstrap = () => new ApplicationError('Enrollment claim unavailable', { code: 'invalid_bootstrap' });
const validDigest = /^[a-f0-9]{64}$/;

export class LocalOperatorAuthority {
  #queued = Promise.resolve();

  constructor({ verifyOperator, rotateOperator, store, secrets, clock, findDesignatedOwner, findRecoveryOwner,
    findRecoverySuccessor, appointRecoverySuccessor, inspect, importMemberships, inspectSurfaces, cutover, issueFactorEnrollment, recoverAccountFactors }) {
    Object.assign(this, { verifyOperator, rotateOperator, store, secrets, clock, findDesignatedOwner, findRecoveryOwner,
      findRecoverySuccessor, appointRecoverySuccessor, inspect, importMemberships, inspectSurfaces, cutover, issueFactorEnrollment, recoverAccountFactors });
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

  async surfaceInventory(proof) {
    await this.#requireOperator(proof);
    const report = await this.inspectSurfaces?.();
    if (!report) throw new ApplicationError('Surface capture unavailable', { code: 'policy_adapter_unavailable' });
    return report;
  }

  applyMembershipImport({ sourceDigest }, proof) {
    return this.#serialize(async () => {
      await this.#requireOperator(proof);
      if (!this.importMemberships) throw new ApplicationError('Membership import unavailable', { code: 'policy_adapter_unavailable' });
      if (typeof sourceDigest !== 'string' || !validDigest.test(sourceDigest)) {
        throw new ApplicationError('The membership preview digest is required', { code: 'invalid_binding' });
      }
      return this.importMemberships(sourceDigest);
    });
  }

  runCutover(operation, input, proof) {
    return this.#serialize(async () => {
      await this.#requireOperator(proof);
      const writer = typeof this.cutover === 'function' ? this.cutover() : this.cutover;
      if (!writer || !['preview', 'activate', 'rollback'].includes(operation)) {
        throw new ApplicationError('Cutover is unavailable', { code: 'policy_adapter_unavailable' });
      }
      return writer[operation](input, () => this.#requireOperator(proof));
    });
  }

  factorEnrollment(target, proof) {
    return this.#factorOperation(target, proof, this.issueFactorEnrollment);
  }

  recoverFactor(target, proof) {
    return this.#factorOperation(target, proof, this.recoverAccountFactors);
  }

  #factorOperation(target, proof, execute) {
    return this.#serialize(async () => {
      const operator = await this.#requireOperator(proof);
      if (!execute) throw new ApplicationError('Account factor operation unavailable', { code: 'policy_adapter_unavailable' });
      if (!isAccessIdentifier(target?.householdId) || !isAccessIdentifier(target?.personId)
          || Object.keys(target).some(key => !['householdId', 'personId'].includes(key))) {
        throw new ApplicationError('A household and person are required', { code: 'invalid_binding' });
      }
      const result = await execute(target);
      await this.rotateOperator(operator);
      return result;
    });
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
      const confirmation = { confirmedAt: this.clock(), keyVersion, ...(owner.sourceDigest && { sourceDigest: owner.sourceDigest }) };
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
      if (!this.#confirmedAdult(owner, previous)) {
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

  #confirmedAdult(owner, claim) {
    return owner.ageClass === 'adult' || (owner.ageClass === 'unknown' && claim?.confirmation
      && claim.confirmation.sourceDigest === owner.sourceDigest);
  }

  #recoveryOwner({ householdId, personId }) {
    const owner = isAccessIdentifier(householdId) && isAccessIdentifier(personId)
      ? this.findRecoveryOwner?.(householdId, personId) : null;
    if (!owner || owner.ageClass !== 'adult' || !isAccessIdentifier(owner.accountId)
      || !Number.isSafeInteger(owner.revision) || owner.revision < 1
      || !Number.isSafeInteger(owner.credentialRevision) || owner.credentialRevision < 0) return null;
    return owner;
  }

  recoverOwner(target, proof) {
    return this.#serialize(async () => {
      const operator = await this.#requireOperator(proof);
      const { householdId, personId } = target;
      const owner = this.#recoveryOwner(target);
      const successor = !owner && this.appointRecoverySuccessor && isAccessIdentifier(householdId) && isAccessIdentifier(personId)
        ? this.findRecoverySuccessor?.(householdId, personId) : null;
      if (!owner && !successor) throw new EntityNotFoundError('Recovery owner', personId);
      const secret = this.secrets.issue();
      const secretDigest = await this.secrets.digest(secret);
      const expiresAt = this.clock() + enrollmentLifetimeMs;
      const enrollmentId = `owner-recovery-${operator.keyVersion}-${expiresAt}`;
      const previous = this.store.read(householdId, personId);
      if (owner) this.#assertRecoveryOwner(target, owner);
      await this.rotateOperator(operator);
      const current = successor ? this.appointRecoverySuccessor(successor) : this.#assertRecoveryOwner(target, owner);
      this.store.write(householdId, personId, { ...previous, kind: successor ? 'successor' : 'recovery', keyVersion: operator.keyVersion, enrollmentId,
        secretDigest, expiresAt, consumedAt: null, accountId: current.accountId, membershipRevision: current.revision,
        credentialRevision: current.credentialRevision,
      });
      return { householdId, personId, secret, expiresAt };
    });
  }

  #assertRecoveryOwner(target, owner) {
    const current = this.#recoveryOwner(target);
    if (current?.accountId !== owner.accountId || current.revision !== owner.revision || current.credentialRevision !== owner.credentialRevision) {
      throw new DomainInvariantError('Recovery owner changed', { code: 'stale_revision' });
    }
    return current;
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
      let result;
      if (claim.kind === 'recovery' || claim.kind === 'successor') {
        const owner = this.#recoveryOwner({ householdId, personId });
        if (!establish || owner?.accountId !== claim.accountId || owner.revision !== claim.membershipRevision) throw invalidBootstrap();
        result = await establish(claim.enrollmentId, { kind: claim.kind, accountId: claim.accountId,
          membershipRevision: claim.membershipRevision, credentialRevision: claim.credentialRevision });
      } else {
        const owner = this.#requireOwner({ householdId, personId });
        if (!this.#confirmedAdult(owner, claim)) throw invalidBootstrap();
        result = establish ? await establish(claim.enrollmentId) : null;
      }
      const consumedAt = this.clock();
      this.store.write(householdId, personId, { ...claim, secretDigest: null, consumedAt });
      return result ?? { householdId, personId, consumedAt };
    });
  }
}
