import { IEnrollmentRepository } from '#apps/auth/ports/IEnrollmentRepository.mjs';
import { isAccessIdentifier } from '#domains/access/value-objects/Membership.mjs';
import { InfrastructureError } from '#system/utils/errors/index.mjs';
import { EntityNotFoundError } from '#domains/core/errors/index.mjs';

const path = 'auth/enrollments';
const schema = 'household-enrollments/v1';

function checkScope(householdId) {
  if (!isAccessIdentifier(householdId)) throw new EntityNotFoundError('Household', 'unresolved');
}

const available = ['pending', 'cancelled', 'consumed'];
function validInvite(row) {
  return row && [row.id, row.accountId, row.personId, row.invitedBy].every(isAccessIdentifier)
    && available.includes(row.status) && typeof row.verifier === 'string' && row.verifier
    && Number.isSafeInteger(row.issuedAt) && Number.isSafeInteger(row.expiresAt) && row.expiresAt > row.issuedAt;
}

export class YamlEnrollmentRepository extends IEnrollmentRepository {
  constructor({ dataService }) {
    super();
    this.data = dataService.household;
  }

  read(householdId) {
    checkScope(householdId);
    try {
      const entry = this.data.readStrictEntry(path, householdId);
      if (!entry.found) return [];
      const { invites, schema: storedSchema, householdId: storedHousehold } = entry.value ?? {};
      if (storedSchema !== schema || storedHousehold !== householdId || !Array.isArray(invites)
        || !invites.every(validInvite) || new Set(invites.map(row => row.id)).size !== invites.length) {
        throw new Error('Invalid enrollment records');
      }
      return invites;
    } catch (cause) {
      throw new InfrastructureError('Enrollment records unavailable', { code: 'store_unreadable', cause });
    }
  }

  write(householdId, invites) {
    checkScope(householdId);
    if (!Array.isArray(invites) || !invites.every(validInvite)
      || !this.data.writeAtomic(path, { schema, householdId, invites }, householdId)) {
      throw new InfrastructureError('Enrollment records could not be saved', { code: 'store_unreadable' });
    }
  }
}
