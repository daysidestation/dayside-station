import { isDeepStrictEqual } from 'node:util';
import { loadContractManifests } from '#system/config/apiContractLoader.mjs';
import { expandContractManifest } from './contractManifest.mjs';
import { workloadBindingEvidence, matchesRegisteredDispatch, validWorkloadPermission, matchesWorkloadObservation } from './registeredDispatch.mjs';

let policies;
function reviewedPolicies(manifests) {
  if (!manifests && policies) return policies;
  const reviewed = new Map();
  for (const raw of manifests ?? loadContractManifests(['tools', '__backend'])) {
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
  if (!manifests) policies = reviewed;
  return reviewed;
}

/** Catalog only reviewed selectors that the actual installed dispatch reports. */
export function registerWorkloadPolicies(catalog, mounted, { delegatedJobs = false, scopedCli = false, manifests } = {}) {
  const reviewed = reviewedPolicies(manifests);
  const pending = [];
  const classified = mounted.map(row => {
    const operation = reviewed.get(JSON.stringify([row.channel, row.operation]));
    if (!operation) return row;
    // Its executor is not set up here, so the job cannot run and gets no permission.
    if (row.workloadAuthority === 'scheduler' && row.workloadExecutor === null) return row;
    if (!matchesWorkloadObservation(operation, row)) throw new Error('Workload dispatcher drift: ' + row.operation);
    const { registeredDispatch: review, action, permission, surfaceId } = operation;
    const evidence = workloadBindingEvidence(row);
    const { owner, kind, projectionId } = evidence;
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
      catalog.registerSurface(evidence);
    }
    return { ...row, surfaceId, mountedBinding: evidence };
  });
  return { mounted: classified, pending };
}

// Run only a reviewed CLI action through an independent, pinned service
// delegation. Never accept an arbitrary scheduler ID or return a credential.
export function allowsWorkloadDispatch(catalog, key, authority, executor) {
  const policy = reviewedPolicies().get(JSON.stringify([key.channel, key.operation]));
  return Boolean(policy?.registeredDispatch.workloadAuthority === authority
    && (authority !== 'scheduler' || policy.registeredDispatch.workloadExecutor === executor)
    && matchesRegisteredDispatch(policy, catalog.surface(key)));
}

export async function checkCliDispatch({ dispatch, householdId, dataRoot, ready, catalog }, request) {
  const { operation, personId } = request ?? {};
  const policy = reviewedPolicies().get(JSON.stringify(['cli', operation]));
  if (operation === 'identity-access inventory') {
    return Boolean(catalog && Object.keys(request).length === 1 && allowsWorkloadDispatch(catalog,
      { surfaceId: 'local-operator-cli', channel: 'cli', operation }, 'operator-inventory'));
  }
  if (policy?.registeredDispatch.workloadAuthority !== 'delegated-cli' || request.dataRoot !== dataRoot
    || request.householdId !== householdId || !ready() || !dispatch) return false;
  const key = { surfaceId: policy.surfaceId, channel: 'cli', operation };
  if (catalog && !allowsWorkloadDispatch(catalog, key, 'delegated-cli')) return false;
  const personal = ['health', 'life'].includes(policy.registeredDispatch.owner);
  if (personal ? typeof personId !== 'string' || !personId.trim() : personId !== null) return false;
  return dispatch(policy.action, receipt =>
    receipt.operation === policy.action && receipt.ownerId === householdId &&
    (!personal || receipt.personId === personId), key, 'delegated-cli');
}
