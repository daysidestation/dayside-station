import { InfrastructureError } from '#system/utils/errors/index.mjs';
import { IAccessPolicyRepository } from '#apps/auth/ports/IAccessPolicyRepository.mjs';
import { validateBindings as validateBindingStructure } from '#domains/access/services/PolicyBindingResolver.mjs';
import { Grant } from '#domains/access/value-objects/Grant.mjs';
import { isAccessIdentifier } from '#domains/access/value-objects/Membership.mjs';
import { DomainInvariantError, ValidationError } from '#domains/core/errors/index.mjs';

const path = 'auth/access';
const emptyPolicy = (householdId) => ({
  schema: householdId === null ? 'installation-access/v1' : 'household-access/v1',
  revision: 0, grants: [], bindings: [], groupProfiles: [], roles: [], assignments: [], groups: [],
});

function immutable(value) {
  if (value && typeof value === 'object') {
    for (const entry of Object.values(value)) immutable(entry);
    Object.freeze(value);
  }
  return value;
}

function editableSnapshot(policy) {
  const { householdId, schema, revision, grants, bindings, groupProfiles, roles, assignments, groups } = policy;
  return { householdId, schema, revision, grants: grants.map(grant => ({ ...grant })),
    bindings, groupProfiles, roles, assignments, groups };
}

export class YamlAccessPolicyStore extends IAccessPolicyRepository {
  /**
   * `skipRetiredGrants`: a saved grant whose permission this build does not declare is
   * left out when the policy is read, where otherwise the whole policy is refused. It
   * gives nothing either way. For readers that decide no request (warning mode).
   */
  constructor({ dataService, catalog, logger, validateBindings = null, validateRoles = null, skipRetiredGrants = false }) {
    super();
    Object.assign(this, { dataService, catalog, logger, validateBindings, validateRoles, skipRetiredGrants });
  }

  #scope(householdId) {
    if (householdId === null) return this.dataService.system;
    if (!isAccessIdentifier(householdId)) throw new ValidationError('Invalid policy household', { code: 'unknown_household' });
    return this.dataService.household;
  }

  #snapshot(householdId, value, validatePermissions = false) {
    const invalid = () => new ValidationError('Invalid access policy', { code: 'invalid_binding' });
    const { schema } = emptyPolicy(householdId);
    if (value?.schema !== schema || (Object.hasOwn(value, 'householdId') && value.householdId !== householdId)
        || !Number.isSafeInteger(value.revision) || value.revision < 0 || !Array.isArray(value.grants)
        || !Array.isArray(value.bindings ?? []) || !Array.isArray(value.groupProfiles ?? [])) throw invalid();
    const seen = new Set();
    const grants = value.grants.flatMap(row => {
      const grant = new Grant(row);
      const action = this.catalog.action(grant.action);
      if (!action && this.skipRetiredGrants && !validatePermissions) return [];
      const installationLimit = householdId === null && grant.mandatory && grant.scope === 'system';
      if (!action || seen.has(grant.id)) throw invalid();
      // System actions have no household membership against which to resolve these selectors.
      if (action.scope === 'system' && ['age', 'group', 'person'].includes(grant.grantee.kind)) throw invalid();
      if (!installationLimit && ((householdId === null) !== (action.scope === 'system')
          || (grant.scope === 'system') !== (action.scope === 'system'))) throw invalid();
      seen.add(grant.id);
      return [grant];
    });
    const bindings = structuredClone(value.bindings ?? []);
    const groupProfiles = structuredClone(value.groupProfiles ?? []);
    const { roles = [], assignments = [], groups = [] } = value;
    const snapshot = { householdId, schema, revision: value.revision, grants, bindings, groupProfiles,
      roles: structuredClone(roles), assignments: structuredClone(assignments), groups: structuredClone(groups) };
    if (![roles, assignments, groups].every(Array.isArray)
        || ([roles, assignments, groups].some(rows => rows.length) && (householdId === null || !this.validateRoles))) throw invalid();
    this.validateRoles?.(snapshot, { validatePermissions });
    const errors = validateBindingStructure(snapshot);
    if (errors.length) {
      const code = errors.some(error => error.code === 'ambiguous_binding') ? 'ambiguous_binding' : 'invalid_binding';
      throw new ValidationError('Invalid policy assignments', { code, details: errors });
    }
    return immutable(snapshot);
  }

  readForDecision(householdId) {
    const { changes: _changes, recovery: _recovery, ...policy } = this.read(householdId);
    if (householdId === null) return immutable(policy);
    const installation = this.read(null);
    return immutable({ ...policy, installationRevision: installation.revision,
      installationLimits: installation.grants.filter(row => row.mandatory) });
  }

  read(householdId) {
    const scope = this.#scope(householdId);
    try {
      const record = scope.readStrictEntry(path, householdId);
      const value = record.found ? record.value : emptyPolicy(householdId);
      const snapshot = this.#snapshot(householdId, value);
      if (value.changes === undefined && value.recovery === undefined) return snapshot;
      if (!Array.isArray(value.changes) || !Array.isArray(value.recovery)
          || value.changes.length > 50 || value.recovery.length !== value.changes.length
          || value.changes.some((row, index) => row.oldRevision !== value.recovery[index]?.revision
            || row.newRevision !== row.oldRevision + 1 || row.newRevision > snapshot.revision
            || typeof row.receipt !== 'string' || !Array.isArray(row.subjects) || !Array.isArray(row.actions)
            || !Array.isArray(row.scopes))) throw Error('Invalid policy history');
      return immutable({ ...snapshot, changes: structuredClone(value.changes), recovery: structuredClone(value.recovery) });
    } catch (cause) {
      this.logger?.error?.('access.store.unreadable', { householdId, store: 'policy' });
      throw new InfrastructureError('Access policy unavailable', { code: 'store_unreadable', cause });
    }
  }

  recoverySnapshot(householdId, revision) {
    const snapshot = this.read(householdId).recovery?.find(row => row.revision === revision);
    if (!snapshot) return null;
    if (snapshot.householdId !== householdId) throw new ValidationError('Invalid recovery household', { code: 'invalid_binding' });
    return this.#snapshot(householdId, snapshot, true);
  }

  // The installed server is the only writer. Synchronous validation and write form one turn.
  activate(householdId, expectedRevision, candidate, receipt) {
    const scope = this.#scope(householdId);
    const current = this.read(householdId);
    try {
      if (current.revision !== expectedRevision) {
        throw new DomainInvariantError('Access policy revision changed', { code: 'stale_revision' });
      }
      const updated = this.#snapshot(householdId, {
        schema: current.schema, ...candidate, revision: current.revision + 1,
      }, true);
      if (updated.bindings.length || updated.groupProfiles.length) {
        if (!this.validateBindings) throw new ValidationError('Policy reference catalog unavailable', { code: 'invalid_binding' });
        this.validateBindings(updated);
      }
      let changes = current.changes;
      let recovery = current.recovery;
      if (receipt !== undefined) {
        if (householdId === null || typeof receipt?.receipt !== 'string' || !receipt.receipt
            || !Array.isArray(receipt.subjects) || !Array.isArray(receipt.actions) || !Array.isArray(receipt.scopes)) {
          throw new ValidationError('Missing publication receipt', { code: 'invalid_binding' });
        }
        const summary = {
          receipt: receipt.receipt, at: receipt.at, realActor: receipt.realActor, effectiveActor: receipt.effectiveActor,
          subjects: receipt.subjects, actions: receipt.actions, scopes: receipt.scopes,
          oldRevision: current.revision, newRevision: updated.revision,
          ...(receipt.sourceRevision !== undefined ? { sourceRevision: receipt.sourceRevision } : {}),
          // Why the revision exists, where no person published it.
          ...(typeof receipt.note === 'string' && receipt.note ? { note: receipt.note.slice(0, 200) } : {}),
        };
        changes = [summary, ...(changes ?? [])].slice(0, 50);
        recovery = [editableSnapshot(current), ...(recovery ?? [])].slice(0, 50);
      }
      const history = changes ? { changes, recovery } : {};
      const published = immutable({ ...updated, ...history });
      const persisted = { ...editableSnapshot(updated), ...history };
      let saved;
      try {
        saved = scope.writeAtomic(path, persisted, householdId);
      } catch (cause) {
        throw new InfrastructureError('Access policy could not be saved', { code: 'store_unreadable', cause });
      }
      if (saved !== true && !(Number.isInteger(saved) && saved > 0)) {
        throw new InfrastructureError('Access policy could not be saved', { code: 'store_unreadable' });
      }
      this.logger?.info?.('access.policy.activated', { householdId, policyRevision: updated.revision });
      return published;
    } catch (error) {
      this.logger?.warn?.('access.policy.rejected', { householdId, policyRevision: current.revision, reason: error.code });
      throw error;
    }
  }
}
