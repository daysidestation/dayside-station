import { ValidationError } from '#domains/core/errors/ValidationError.mjs';
import { AuthorizationError, ConflictError, NotFoundError, OperationUnavailableError } from '#apps/common/errors/SemanticErrors.mjs';
import {
  ServiceCredentialConflict, isCredentialIdentifier, isCredentialVersion, normalizeServiceCredential,
} from './ports/IServiceCredentialRepository.mjs';

export const SERVICE_CREDENTIAL_MANAGEMENT_ACTION = 'credential.manage';
const PREFIX = 'dlsc1';
const SECRET = /^[A-Za-z0-9_-]{43}$/;
const MAX_ROTATION_OVERLAP_MS = 5 * 60_000;
const MAX_BEARER_LENGTH = 324;

function parseCredential(credential) {
  if (typeof credential !== 'string' || credential.length > MAX_BEARER_LENGTH) return null;
  const fields = credential.split('~');
  const [prefix, householdId, credentialId, versionText, secret] = fields;
  if (fields.length !== 5 || prefix !== PREFIX || ![householdId, credentialId].every(isCredentialIdentifier)
      || !/^[1-9][0-9]{0,15}$/.test(versionText) || !SECRET.test(secret)) return null;
  const version = Number(versionText);
  return isCredentialVersion(version) ? { householdId, credentialId, version } : null;
}

function identity(record, version = record.version) {
  const { householdId, credentialId, kind, id, grants, owner, bindingRevision } = record;
  return Object.freeze({ householdId, credentialId, kind, id, version, grants, owner, bindingRevision });
}

function metadata(record) {
  return Object.freeze({
    ...identity(record), usages: record.usages, revoked: record.revoked,
    previousVersionExpiresAt: record.previous?.expiresAt ?? null,
  });
}

/** Lifecycle for unattended callers. Composition supplies the household management authorization boundary. */
export class ServiceCredentialRegistry {
  #repository;
  #secrets;
  #runManagementAuthorized;
  #resolveEnrollment;
  #resolveMembership;
  #now;
  #logger;
  #audit;

  constructor({ repository, secrets, runManagementAuthorized, resolveEnrollment = null, resolveMembership = null, now, logger = null, audit = null }) {
    if (typeof repository?.read !== 'function' || typeof repository.write !== 'function'
        || typeof secrets?.generate !== 'function' || typeof secrets.digest !== 'function'
        || typeof secrets.matches !== 'function' || typeof runManagementAuthorized !== 'function'
        || (resolveEnrollment !== null && typeof resolveEnrollment !== 'function')
        || (resolveMembership !== null && typeof resolveMembership !== 'function') || typeof now !== 'function'
        || (audit !== null && typeof audit !== 'function')) {
      throw new TypeError('ServiceCredentialRegistry requires a repository, secret adapter, authorization boundary and clock');
    }
    this.#repository = repository;
    this.#secrets = secrets;
    this.#runManagementAuthorized = runManagementAuthorized;
    this.#resolveEnrollment = resolveEnrollment;
    this.#resolveMembership = resolveMembership;
    this.#now = now;
    this.#logger = logger;
    this.#audit = audit;
  }

  #time() {
    const timestamp = this.#now();
    if (!Number.isSafeInteger(timestamp) || timestamp < 0) {
      throw new OperationUnavailableError('Credential clock is unavailable', { code: 'credential_clock_unavailable' });
    }
    return timestamp;
  }

  async #manage({ ctx, householdId, credentialId }, operation, effect, publication = null) {
    if (![householdId, credentialId].every(isCredentialIdentifier)) {
      throw new ValidationError('Invalid service credential identity', { code: 'invalid_service_credential' });
    }
    if (ctx?.householdId !== householdId) {
      throw new AuthorizationError('Credential management requires the active household', { code: 'forbidden' });
    }
    return this.#runManagementAuthorized({
      ctx, householdId, credentialId, operation, action: SERVICE_CREDENTIAL_MANAGEMENT_ACTION, publication,
    }, effect);
  }

  async #read(householdId, credentialId) {
    const record = await this.#repository.read(householdId, credentialId);
    if (record === null) return null;
    if (record?.householdId !== householdId || record?.credentialId !== credentialId) {
      throw new OperationUnavailableError('Credential storage returned a different identity', { code: 'store_unreadable' });
    }
    return record;
  }

  async #current(householdId, credentialId) {
    const record = await this.#read(householdId, credentialId);
    if (!record) throw new NotFoundError('Service credential', credentialId, { code: 'credential_not_found' });
    return record;
  }

  async #currentForChange(householdId, credentialId, expectedVersion) {
    if (!isCredentialVersion(expectedVersion)) {
      throw new ValidationError('Expected credential version must be a positive integer', { code: 'invalid_service_credential' });
    }
    const current = await this.#current(householdId, credentialId);
    if (current.version !== expectedVersion) throw new ServiceCredentialConflict(expectedVersion, current.version);
    if (current.revoked) throw new ConflictError('Service credential was revoked', { code: 'credential_revoked' });
    return current;
  }

  #newCredential(fields) {
    const secret = this.#secrets.generate();
    if (typeof secret !== 'string' || !SECRET.test(secret)) {
      throw new OperationUnavailableError('Credential generation is unavailable', { code: 'credential_generation_unavailable' });
    }
    const credential = [PREFIX, fields.householdId, fields.credentialId, fields.version, secret].join('~');
    const record = normalizeServiceCredential({ ...fields, verifierDigest: this.#secrets.digest(credential) });
    return { credential, record };
  }

  #publish(ctx, operation, record, expectedVersion, allowBindingUpdate = false) {
    const { householdId, credentialId } = record;
    return this.#repository.write(record, expectedVersion, {
      allowBindingUpdate,
      beforeCommit: publish => this.#manage({ ctx, householdId, credentialId }, operation, publish, metadata(record)),
    });
  }

  #log(event, record, ctx) {
    const { householdId, kind, id, version } = record;
    const actorId = typeof ctx?.actor?.id === 'string' ? ctx.actor.id : null;
    const receipt = { householdId, kind, id, credentialId: record.credentialId, version, actorId, actorAccountId: actorId };
    try { this.#logger?.info?.(`access.credential.${event}`, receipt); }
    catch { /* A logger failure cannot change a committed credential result. */ }
    try { this.#audit?.(`access.credential.${event}`, receipt); } catch { /* Audit recording cannot undo a committed credential change. */ }
  }

  issue({ ctx, householdId, credentialId, kind, id, usages, grants }) {
    return this.#manage({ ctx, householdId, credentialId }, 'issue', async () => {
      if (await this.#read(householdId, credentialId)) {
        throw new ConflictError('Service credential already exists', { code: 'credential_already_exists' });
      }
      const enrollment = this.#resolveEnrollment
        ? await this.#resolveEnrollment(householdId, credentialId)
        : { kind, id, usages, grants };
      if (!enrollment) throw new NotFoundError('Service credential enrollment', credentialId, { code: 'credential_enrollment_not_found' });
      let owner = null;
      if (enrollment.ownerPersonId) {
        const membership = await this.#resolveMembership?.(householdId, enrollment.ownerPersonId);
        if (!membership?.active || !membership.accountId || membership.personId !== enrollment.ownerPersonId) {
          throw new ValidationError('Credential owner must be an active linked household member', { code: 'invalid_owner_binding' });
        }
        owner = { householdId, accountId: membership.accountId, personId: membership.personId };
      }
      const { credential, record } = this.#newCredential({
        ...enrollment, householdId, credentialId, version: 1, revoked: false, previous: null,
        owner, bindingRevision: owner ? 1 : 0,
      });
      await this.#publish(ctx, 'issue', record, null);
      this.#log('issued', record, ctx);
      return Object.freeze({ credential, metadata: metadata(record) });
    });
  }

  rotate({ ctx, householdId, credentialId, expectedVersion, overlapMs = 0 }) {
    return this.#manage({ ctx, householdId, credentialId }, 'rotate', async () => {
      const current = await this.#currentForChange(householdId, credentialId, expectedVersion);
      if (!Number.isSafeInteger(overlapMs) || overlapMs < 0 || overlapMs > MAX_ROTATION_OVERLAP_MS
          || (overlapMs > 0 && current.kind !== 'service')) {
        throw new ValidationError('Credential rotation overlap is invalid', { code: 'invalid_credential_overlap' });
      }
      const previous = overlapMs > 0 ? {
        version: current.version, verifierDigest: current.verifierDigest, expiresAt: this.#time() + overlapMs,
      } : null;
      const { credential, record } = this.#newCredential({ ...current, version: current.version + 1, previous });
      await this.#publish(ctx, 'rotate', record, expectedVersion);
      this.#log('rotated', record, ctx);
      return Object.freeze({ credential, metadata: metadata(record) });
    });
  }

  revoke({ ctx, householdId, credentialId, expectedVersion }) {
    return this.#manage({ ctx, householdId, credentialId }, 'revoke', async () => {
      const current = await this.#currentForChange(householdId, credentialId, expectedVersion);
      const record = normalizeServiceCredential({
        ...current, version: current.version + 1, revoked: true, verifierDigest: null, previous: null,
      });
      await this.#publish(ctx, 'revoke', record, expectedVersion);
      this.#log('revoked', record, ctx);
      return metadata(record);
    });
  }

  metadata({ ctx, householdId, credentialId }) {
    return this.#manage({ ctx, householdId, credentialId }, 'metadata', async () =>
      metadata(await this.#current(householdId, credentialId)));
  }

  bindOwner({ ctx, householdId, credentialId, expectedVersion, expectedBindingRevision, personId }) {
    return this.#manage({ ctx, householdId, credentialId }, 'bind-owner', async () => {
      const current = await this.#currentForChange(householdId, credentialId, expectedVersion);
      if (!Number.isSafeInteger(expectedBindingRevision) || expectedBindingRevision < 0) {
        throw new ValidationError('Expected owner binding revision must be a nonnegative integer', { code: 'invalid_owner_binding' });
      }
      if (current.bindingRevision !== expectedBindingRevision) {
        throw new ServiceCredentialConflict(expectedBindingRevision, current.bindingRevision);
      }
      if (current.kind !== 'device' || !current.usages.some(usage => ['phone-inbox', 'journalist.voice'].includes(usage))) {
        throw new ValidationError('Owner binding requires an enrolled phone credential', { code: 'invalid_owner_binding' });
      }
      const membership = await this.#resolveMembership?.(householdId, personId);
      if (!membership?.active || !membership.accountId || membership.personId !== personId) {
        throw new ValidationError('Owner must be an active linked household member', { code: 'invalid_owner_binding' });
      }
      const owner = { householdId, accountId: membership.accountId, personId: membership.personId };
      if (current.owner?.accountId === owner.accountId && current.owner?.personId === owner.personId) return metadata(current);
      const record = normalizeServiceCredential({
        ...current, owner, bindingRevision: current.bindingRevision + 1,
      });
      await this.#publish(ctx, 'bind-owner', record, expectedVersion, true);
      this.#log('owner-bound', record, ctx);
      return metadata(record);
    });
  }

  async #currentIdentity(record, version = record.version) {
    if (record.owner) {
      const membership = await this.#resolveMembership?.(record.householdId, record.owner.personId);
      if (!membership?.active || membership.accountId !== record.owner.accountId) return null;
    }
    return identity(record, version);
  }

  async verify({ credential, usage, originHouseholdId = null } = {}) {
    const claims = parseCredential(credential);
    if (!claims || !isCredentialIdentifier(usage)
        || (originHouseholdId !== null && originHouseholdId !== claims.householdId)) return null;
    const { householdId, credentialId, version } = claims;
    const record = await this.#read(householdId, credentialId);
    if (!record || record.revoked || !record.usages.includes(usage)) return null;
    if (version === record.version && this.#secrets.matches(credential, record.verifierDigest)) {
      return this.#currentIdentity(record);
    }
    const previous = record.previous;
    return previous?.version === version && this.#time() < previous.expiresAt
      && this.#secrets.matches(credential, previous.verifierDigest) ? this.#currentIdentity(record, version) : null;
  }

  /** Recheck previously authenticated version claims before delayed work or delivery. */
  async verifyVersion({ householdId, credentialId, version, usage } = {}) {
    if (![householdId, credentialId, usage].every(isCredentialIdentifier) || !isCredentialVersion(version)) return null;
    const record = await this.#read(householdId, credentialId);
    return record && !record.revoked && record.version === version && record.usages.includes(usage)
      ? this.#currentIdentity(record) : null;
  }
}
