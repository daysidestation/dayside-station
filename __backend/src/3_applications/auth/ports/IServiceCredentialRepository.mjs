import { ApplicationError } from '#apps/common/errors/ApplicationError.mjs';
import { ValidationError } from '#domains/core/errors/ValidationError.mjs';

const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
const DIGEST = /^[a-f0-9]{64}$/;
const PAIRING_WAYS = ['code', 'installer', 'claim'];

export const isCredentialIdentifier = value => typeof value === 'string' && ID.test(value);
export const isCredentialVersion = value => Number.isSafeInteger(value) && value > 0;
const isDigest = value => typeof value === 'string' && DIGEST.test(value);

function invalidCredential() {
  return new ValidationError('Invalid service credential record', { code: 'invalid_service_credential' });
}

function normalizeGrants(grants, kind, id) {
  if (!Array.isArray(grants)) throw invalidCredential();
  const identifiers = new Set();
  return Object.freeze(Array.from(grants, grant => {
    const resource = grant?.resource ?? null;
    const scoped = grant?.scope === 'household' || grant?.scope === 'resource';
    if (!scoped || !isCredentialIdentifier(grant.id) || !isCredentialIdentifier(grant.action)
        || identifiers.has(grant.id) || grant.grantee?.kind !== kind || grant.grantee.id !== id
        || (grant.effect !== undefined && grant.effect !== 'allow')
        || (grant.scope === 'resource' && resource === null)
        || (resource !== null && ![resource.type, resource.id].every(isCredentialIdentifier))) {
      throw invalidCredential();
    }
    identifiers.add(grant.id);
    return Object.freeze({
      id: grant.id,
      action: grant.action,
      grantee: Object.freeze({ kind, id }),
      scope: grant.scope,
      resource: resource === null ? null : Object.freeze({ type: resource.type, id: resource.id }),
      effect: 'allow',
    });
  }));
}

/** Validate the stored record and project only fields owned by the credential contract. */
export function normalizeServiceCredential(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw invalidCredential();
  const { householdId, credentialId, kind, id, version, usages, grants, revoked, verifierDigest, previous } = input;
  const owner = input.owner ?? null;
  const bindingRevision = input.bindingRevision ?? 0;
  if (![householdId, credentialId, id].every(isCredentialIdentifier)
      || (kind !== 'device' && kind !== 'service') || !isCredentialVersion(version)
      || !Array.isArray(usages) || !usages.length || ![...usages].every(isCredentialIdentifier)
      || new Set(usages).size !== usages.length || typeof revoked !== 'boolean'
      || !Number.isSafeInteger(bindingRevision) || bindingRevision < 0
      || (owner !== null && (kind !== 'device' || !owner || owner.householdId !== householdId
        || !isCredentialIdentifier(owner.accountId) || !isCredentialIdentifier(owner.personId)
        || bindingRevision < 1))
      || (revoked ? verifierDigest !== null : !isDigest(verifierDigest))) {
    throw invalidCredential();
  }
  if (previous !== null && (
    !previous || revoked || kind !== 'service' || version <= 1 || previous.version !== version - 1
    || !isDigest(previous.verifierDigest) || previous.verifierDigest === verifierDigest
    || !Number.isSafeInteger(previous.expiresAt) || previous.expiresAt <= 0
  )) {
    throw invalidCredential();
  }
  const station = usages.includes('station');
  const { stationKey = null, claimExpiresAt = null } = input;
  // When and how a screen was paired. Shown to an administrator, and decides nothing.
  const pairing = station && !revoked && input.pairing ? input.pairing : null;
  if (pairing && (!Number.isSafeInteger(pairing.at) || pairing.at < 0 || !PAIRING_WAYS.includes(pairing.how))) throw invalidCredential();
  if (station && (kind !== 'device' || usages.length !== 1 || owner || (!revoked && !(stationKey === null
    ? isCredentialVersion(claimExpiresAt)
    : claimExpiresAt === null && typeof stationKey === 'string' && stationKey.length === 124)))) throw invalidCredential();
  return Object.freeze({
    ...(station && !revoked ? { stationKey, claimExpiresAt } : {}),
    ...(pairing && { pairing: Object.freeze({ at: pairing.at, how: pairing.how }) }),
    householdId, credentialId, kind, id, version, revoked, verifierDigest,
    owner: owner === null ? null : Object.freeze({ ...owner }), bindingRevision,
    usages: Object.freeze([...usages]), grants: normalizeGrants(grants, kind, id),
    previous: previous === null ? null : Object.freeze({
      version: previous.version, verifierDigest: previous.verifierDigest, expiresAt: previous.expiresAt,
    }),
  });
}

export class ServiceCredentialConflict extends ApplicationError {
  constructor(expectedVersion, actualVersion) {
    super('Service credential changed before publication', { code: 'stale_revision', expectedVersion, actualVersion });
  }
}

/** Explicit household storage. Reads return a normalized record, or null for absence. */
export class IServiceCredentialRepository {
  read(_householdId, _credentialId) {
    throw new Error('IServiceCredentialRepository.read must be implemented');
  }

  /** Advance the credential version on every write, including owner changes. */
  async write(_record, _expectedVersion, _options = {}) {
    throw new Error('IServiceCredentialRepository.write must be implemented');
  }
}

/** Operations on high entropy bearer material and its stored verifier digest. */
export class IServiceCredentialSecrets {
  generate() { throw new Error('IServiceCredentialSecrets.generate must be implemented'); }
  digest(_credential) { throw new Error('IServiceCredentialSecrets.digest must be implemented'); }
  matches(_credential, _digest) { throw new Error('IServiceCredentialSecrets.matches must be implemented'); }
  seal(_text) { throw new Error('IServiceCredentialSecrets.seal must be implemented'); }
  sealed(_text, _seal) { throw new Error('IServiceCredentialSecrets.sealed must be implemented'); }
}
