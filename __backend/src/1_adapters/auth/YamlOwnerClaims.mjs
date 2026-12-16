import { InfrastructureError } from '#system/utils/errors/index.mjs';
import { isAccessIdentifier } from '#domains/access/value-objects/Membership.mjs';

const path = 'auth/owner-claims';
const schema = 'household-owner-claims/v1';
const version = value => Number.isSafeInteger(value) && value >= 1;
const time = value => Number.isSafeInteger(value) && value >= 0;

function validClaim(row) {
  if (!row || !isAccessIdentifier(row.personId)) return false;
  if (row.confirmation !== undefined && (!time(row.confirmation?.confirmedAt) || !version(row.confirmation?.keyVersion)
    || (row.confirmation.sourceDigest !== undefined && !/^[a-f0-9]{64}$/.test(row.confirmation.sourceDigest)))) return false;
  if (row.enrollmentId === undefined) return Boolean(row.confirmation);
  if (!isAccessIdentifier(row.enrollmentId) || !version(row.keyVersion) || !time(row.expiresAt)
    || !(row.consumedAt === null ? typeof row.secretDigest === 'string' && row.secretDigest.length > 0 : time(row.consumedAt) && row.secretDigest === null)) return false;
  if (row.kind === undefined) return true;
  return ['recovery', 'successor'].includes(row.kind) && isAccessIdentifier(row.accountId) && version(row.membershipRevision)
    && Number.isSafeInteger(row.credentialRevision) && row.credentialRevision >= 0;
}

export class YamlOwnerClaims {
  constructor({ dataService }) { this.data = dataService.household; }

  #rows(householdId) {
    if (!isAccessIdentifier(householdId)) throw new Error('Invalid owner claim household');
    try {
      const entry = this.data.readStrictEntry(path, householdId);
      if (!entry.found) return [];
      const value = entry.value;
      if (value?.schema !== schema || value.householdId !== householdId || !Array.isArray(value.claims)
        || !value.claims.every(validClaim) || new Set(value.claims.map(row => row.personId)).size !== value.claims.length) {
        throw new Error('Invalid owner claims');
      }
      return value.claims;
    } catch (cause) {
      throw new InfrastructureError('Owner claims unavailable', { code: 'store_unreadable', cause });
    }
  }

  read(householdId, personId) {
    return this.#rows(householdId).find(row => row.personId === personId) ?? null;
  }

  write(householdId, personId, claim) {
    const row = { ...claim, personId };
    if (!validClaim(row)) throw new Error('Invalid owner claim');
    const previous = this.#rows(householdId);
    const claims = [...previous.filter(entry => entry.personId !== personId), row];
    if (!this.data.writeAtomic(path, { schema, householdId, claims }, householdId)) {
      throw new InfrastructureError('Owner claim could not be saved', { code: 'store_unreadable' });
    }
  }
}
