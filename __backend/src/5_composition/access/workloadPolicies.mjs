import { isDeepStrictEqual } from 'node:util';
import { loadContractManifests } from '#system/config/apiContractLoader.mjs';
import { expandContractManifest } from './contractManifest.mjs';
import { registeredBindingDTO, matchesRegisteredDispatch, validWorkloadPermission, matchesWorkloadObservation } from './registeredDispatch.mjs';

let policies;
function reviewedPolicies() {
  if (policies) return policies;
  const reviewed = new Map();
  for (const raw of loadContractManifests(['tools', '__backend'])) {
    const { declaration, errors } = expandContractManifest(raw);
    if (errors.length) throw new Error('Invalid workload contract: ' + raw.owner);
    for (const operation of declaration.operations.filter(row => ['cli', 'job'].includes(row.channel))) {
      const permission = declaration.permissions.find(row => row.id === operation.action);
      const review = operation.registeredDispatch;
      const key = JSON.stringify([operation.channel, operation.operation]);
      if (!review?.workloadAuthority || !permission || reviewed.has(key)
          || !validWorkloadPermission(operation, permission)) throw new Error('Invalid workload contract: ' + operation.operation);
      reviewed.set(key, { ...operation, owner: declaration.owner, permission });
    }
  }
  policies = reviewed;
  return reviewed;
}

/** Catalog only reviewed selectors that the actual installed dispatch reports. */
export function registerWorkloadPolicies(catalog, mounted, { delegatedJobs = false, scopedCli = false } = {}) {
  const pending = [];
  const classified = mounted.map(row => {
    const operation = reviewedPolicies().get(JSON.stringify([row.channel, row.operation]));
    if (!operation) return row;
    if (!matchesWorkloadObservation(operation, row)) throw new Error('Workload dispatcher drift: ' + row.operation);
    const { registeredDispatch: review, action, permission, surfaceId } = operation;
    const { owner, kind, projectionId, effectTarget } = review;
    const inheritedPolicy = { owner, action, kind };
    if (row.channel === 'job' ? !delegatedJobs : ['delegated-cli', 'operator-inventory'].includes(review.workloadAuthority) && !scopedCli) {
      const unresolved = { ...row, inheritedPolicy };
      pending.push(unresolved);
      return unresolved;
    }
    const selector = { surfaceId, channel: row.channel, operation: row.operation };
    const existing = catalog.legacySurface(selector);
    if (existing && !matchesRegisteredDispatch(operation, existing)) throw new Error('Conflicting workload binding: ' + row.operation);
    const constraints = { id: action, scope: permission.scope, callerKinds: permission.callerKinds,
      surfaces: permission.surfaces, proof: permission.proof };
    if (catalog.action(action)) {
      if (!validWorkloadPermission(operation, { ...permission, ...catalog.action(action) })) throw new Error('Conflicting workload action: ' + action);
    } else catalog.registerAction(constraints);
    if (!existing) {
      if (kind === 'data' && !catalog.projection(action, projectionId)) catalog.registerProjection({ id: projectionId, action, audience: 'actor' });
      catalog.registerSurface({ ...selector, owner, action, kind, ...(kind === 'data' ? { projectionId } : { effectTarget }) });
    }
    return { ...row, surfaceId, mountedBinding: registeredBindingDTO(catalog.legacySurface(selector)) };
  });
  return { mounted: classified, pending };
}

// Run only a reviewed CLI action through an independent, pinned service
// delegation. Never accept an arbitrary scheduler ID or return a credential.
export function allowsWorkloadDispatch(catalog, key, authority, module) {
  const policy = reviewedPolicies().get(JSON.stringify([key.channel, key.operation]));
  return Boolean(policy?.registeredDispatch.workloadAuthority === authority
    && (authority !== 'scheduler' || policy.registeredDispatch.workloadModule === module)
    && matchesRegisteredDispatch(policy, catalog.surface(key)));
}

export async function checkCliDispatch({ dispatch, householdId, dataRoot, ready, catalog }, request) {
  const { operation, personId } = request ?? {};
  const policy = reviewedPolicies().get(JSON.stringify(['cli', operation]));
  if (policy?.registeredDispatch.workloadAuthority !== 'delegated-cli' || request.dataRoot !== dataRoot
    || request.householdId !== householdId || !ready() || !dispatch) return false;
  const key = { surfaceId: policy.surfaceId, channel: 'cli', operation };
  if (catalog && !allowsWorkloadDispatch(catalog, key, 'delegated-cli')) return false;
  return dispatch(policy.action, receipt =>
    receipt.operation === policy.action && receipt.ownerId === householdId &&
    (policy.registeredDispatch.owner === 'health' ? Boolean(personId) && receipt.personId === personId : personId === null), key, 'delegated-cli');
}
