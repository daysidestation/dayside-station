import { InfrastructureError } from '#system/utils/errors/index.mjs';

const PATH = 'auth/service-enrollments';
const SCHEMA = 'household-service-enrollments/v1';

/** Read-only server-side allowlist for which household targets may receive credentials. */
export class YamlServiceCredentialEnrollmentSource {
  #dataService;
  #householdIds;

  constructor({ dataService, householdIds } = {}) {
    if (typeof dataService?.household?.readStrictEntry !== 'function' || typeof householdIds !== 'function') {
      throw new TypeError('Enrollment source requires strict household reads and configured household IDs');
    }
    this.#dataService = dataService;
    this.#householdIds = householdIds;
  }

  #document(householdId) {
    const configured = this.#householdIds();
    if (!Array.isArray(configured) || !configured.includes(householdId)) {
      throw new InfrastructureError('Credential enrollment household is unavailable', { code: 'store_unavailable' });
    }
    let entry;
    try { entry = this.#dataService.household.readStrictEntry(PATH, householdId); }
    catch { throw new InfrastructureError('Credential enrollment configuration is unreadable', { code: 'store_unreadable', householdId }); }
    if (!entry.found) return null;
    const document = entry.value;
    if (document?.schema !== SCHEMA || document.householdId !== householdId || !Array.isArray(document.enrollments)) {
      throw new InfrastructureError('Credential enrollment configuration is invalid', { code: 'store_unreadable', householdId });
    }
    const ids = document.enrollments.map(row => row?.credentialId);
    if (ids.some(id => typeof id !== 'string' || !id) || new Set(ids).size !== ids.length) {
      throw new InfrastructureError('Credential enrollment configuration is invalid', { code: 'store_unreadable', householdId });
    }
    return document.enrollments;
  }

  #normalize(householdId, row) {
    const { kind, id, usages, grants, ownerPersonId = null } = row;
    if (!['device', 'service'].includes(kind) || typeof id !== 'string'
        || !Array.isArray(usages) || !Array.isArray(grants)) {
      throw new InfrastructureError('Credential enrollment target is invalid', { code: 'store_unreadable', householdId });
    }
    if (ownerPersonId !== null && (kind !== 'device' || typeof ownerPersonId !== 'string' || !ownerPersonId)) {
      throw new InfrastructureError('Credential owner enrollment is invalid', { code: 'store_unreadable', householdId });
    }
    return Object.freeze({ householdId, credentialId: row.credentialId, kind, id, ownerPersonId,
      usages: Object.freeze([...usages]), grants: Object.freeze([...grants]) });
  }

  list(householdId) {
    const rows = this.#document(householdId);
    return Object.freeze((rows ?? []).map(row => this.#normalize(householdId, row)));
  }

  resolve(householdId, credentialId) {
    const rows = this.#document(householdId);
    if (!rows) return null;
    const row = rows.find(enrollment => enrollment.credentialId === credentialId);
    return row ? this.#normalize(householdId, row) : null;
  }
}

export default YamlServiceCredentialEnrollmentSource;
