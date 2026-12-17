import { requireOwnerContinuity } from '#domains/access/services/OwnerSuccession.mjs';
import { IMembershipRepository } from '#apps/auth/ports/IMembershipRepository.mjs';
import { Membership, isAccessIdentifier } from '#domains/access/value-objects/Membership.mjs';
import { ValidationError } from '#domains/core/errors/index.mjs';
import { InfrastructureError } from '#system/utils/errors/index.mjs';

const path = 'auth/memberships';
const schema = 'household-memberships/v1';

function requireId(householdId) {
  if (!isAccessIdentifier(householdId)) throw new ValidationError('Invalid household ID', { code: 'unknown_household' });
}

function rosterFor(householdId, document) {
  if (document?.schema !== schema || document.householdId !== householdId
      || !Number.isSafeInteger(document.revision) || document.revision < 1 || !Array.isArray(document.members)) {
    throw new Error('Invalid membership roster');
  }
  const members = document.members.map(row => new Membership(row));
  const seen = { personId: new Set(), accountId: new Set(), alias: new Set(), storageKey: new Set() };
  for (const member of members) {
    if (member.householdId !== householdId || member.revision > document.revision) {
      throw new Error('Membership falls outside roster scope');
    }
    for (const [field, values] of Object.entries(seen)) {
      const value = member[field];
      if (value === null) continue;
      if (values.has(value)) throw new Error('Duplicate membership identifier');
      values.add(value);
    }
  }
  return Object.freeze({ householdId, schema, revision: document.revision, members: Object.freeze(members) });
}

export class YamlMembershipRepository extends IMembershipRepository {
  constructor({ dataService, logger = null, validateMemberships = null }) {
    super();
    this.data = dataService.household;
    this.logger = logger;
    this.validateMemberships = validateMemberships;
  }

  read(householdId) {
    requireId(householdId);
    try {
      const entry = this.data.readStrictEntry(path, householdId);
      return entry.found ? rosterFor(householdId, entry.value) : null;
    } catch (cause) {
      this.logger?.error?.('access.store.unreadable', { householdId, store: 'memberships' });
      throw new InfrastructureError('Membership roster unavailable', { code: 'store_unreadable', cause });
    }
  }

  write(householdId, value) {
    requireId(householdId);
    const roster = rosterFor(householdId, value);
    requireOwnerContinuity(this.read(householdId)?.members ?? [], roster.members);
    this.validateMemberships?.(householdId, roster);
    const document = { ...roster, members: roster.members.map(member => ({ ...member, roles: [...member.roles] })) };
    if (!this.data.writeAtomic(path, document, householdId)) {
      throw new InfrastructureError('Membership roster could not be saved', { code: 'store_unreadable' });
    }
  }
}
