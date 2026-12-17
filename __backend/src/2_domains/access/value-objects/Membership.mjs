import { DomainInvariantError, ValidationError } from '#domains/core/errors/index.mjs';

const identifier = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,121}$/;
const ageClasses = new Set(['adult', 'child', 'teen', 'unknown']);

export function isAccessIdentifier(value) {
  return typeof value === 'string' && identifier.test(value);
}

export function normalizeLoginAlias(value) {
  return typeof value === 'string' ? value.normalize('NFKC').trim().toLowerCase() : '';
}

export class Membership {
  constructor({ householdId, personId, accountId = null, storageKey, ageClass, roles, groups = [], active, revision, alias = null }) {
    if (![householdId, personId, storageKey].every(isAccessIdentifier)
      || (accountId !== null && !isAccessIdentifier(accountId))
      || !ageClasses.has(ageClass)
      || !Array.isArray(groups) || !groups.every(isAccessIdentifier)
      || !Array.isArray(roles) || !roles.every(isAccessIdentifier)
      || typeof active !== 'boolean'
      || !Number.isSafeInteger(revision) || revision < 1) {
      throw new ValidationError('Invalid household membership', { code: 'invalid_membership' });
    }
    if (ageClass !== 'adult' && roles.some(role => role === 'owner' || role === 'admin')) {
      throw new DomainInvariantError('An eligible adult is required for this role', { code: 'adult_required' });
    }
    const normalizedAlias = alias === null ? null : normalizeLoginAlias(alias);
    if (normalizedAlias !== null && (!accountId || !normalizedAlias || normalizedAlias.length > 128 || /[\p{Cc}\p{Cf}]/u.test(normalizedAlias))) {
      throw new ValidationError('Invalid household login alias', { code: 'invalid_login_alias' });
    }
    Object.assign(this, {
      householdId, personId, accountId, storageKey, ageClass,
      groups: Object.freeze([...new Set(groups)]), roles: Object.freeze([...new Set(roles)]), active, revision, alias: normalizedAlias,
    });
    Object.freeze(this);
  }
}
