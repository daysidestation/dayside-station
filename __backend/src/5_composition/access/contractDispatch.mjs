import { ResourceRef } from '#domains/access/value-objects/ResourceRef.mjs';
import { ApplicationError } from '#apps/common/errors/ApplicationError.mjs';

export const contractParentKey = ({ surfaceId, channel, operation }) => JSON.stringify([surfaceId, channel, operation]);

export function refuseContract(reason = 'forbidden') {
  const error = new ApplicationError('Access refused', { code: 'forbidden' });
  error.accessDecision = Object.freeze({ effect: 'deny', reason, policyRevision: null });
  throw error;
}

// A migrated parent reserves every selector, including unknown selectors. Only
// an independently retained legacy binding may use the existing dispatch path.
export function contractBinding(catalog, key) {
  const contract = catalog.contractOperation(key);
  if (contract) return { contract };
  if (catalog.contractVariants(key).length) return null;
  const legacy = catalog.surface(key);
  return legacy ? { legacy } : null;
}

// Workload verification returns grants filtered to one action and resource.
// Keep the independent transport pin while obtaining the compiled permission's
// exact credential grant from the same current principal.
export function workloadPermission(principal, verifyWorkload) {
  return async (action, resource) => {
    const current = await verifyWorkload(action, { ...resource, householdId: resource.householdId ?? principal.householdId });
    return current && ['householdId', 'kind', 'id', 'credentialId', 'version', 'bindingRevision']
      .every(field => current[field] === principal[field]) ? current : null;
  };
}

/** Call after transport authentication and input validation, with server-owned input. */
export async function dispatchContract({ key, ctx, input, resolve, invoke, accessService, catalog,
  operationId = null, revalidate = null, preview = false, verifyPermission = null }) {
  const rule = key && catalog.contractOperation(key);
  const run = (binding, effect) => dispatchPermission({ binding, ctx, input, resolve, invoke: effect,
    accessService, catalog, operationId, revalidate, preview, verifyPermission });
  if (!rule?.additionalPermissions?.length) return run(rule, invoke);
  return run(rule, result => invoke({
    ...result,
    authorizeAdditional(action, effect) {
      const additional = rule?.additionalPermissions?.find(permission => permission.action === action);
      if (!additional || preview) refuseContract('unknown_operation');
      return run({ ...additional, access: 'protected' }, effect);
    },
  }));
}

async function dispatchPermission({ binding: rule, ctx, input, resolve, invoke, accessService, catalog,
  operationId, revalidate, preview, verifyPermission }) {
  if (!rule || !['public', 'protected'].includes(rule.access)) refuseContract('unknown_operation');
  if (rule.access === 'public') return preview ? undefined : invoke();
  const resolver = catalog.contractResolver(rule.resolver);
  if (!resolver || (resolve && resolve !== resolver)) refuseContract('unbound_resource');
  const verified = await resolver(ctx, input);
  if (!verified) refuseContract('foreign_resource');
  let resource;
  try { resource = verified instanceof ResourceRef ? verified : new ResourceRef(verified); }
  catch (error) {
    if (error.code === 'invalid_access_resource') refuseContract('foreign_resource');
    throw error;
  }
  if (resource.type !== rule.resourceType || resource.householdId !== (rule.scope === 'system' ? null : ctx?.householdId)
      || (rule.scope !== 'system' && !resource.householdId) || (rule.scope === 'person' && !resource.ownerId)) {
    refuseContract('foreign_resource');
  }
  if (verifyPermission) {
    const principal = await verifyPermission(rule.action, resource);
    if (!principal) refuseContract('forbidden');
    ctx = { ...ctx, credentialGrants: principal.grants };
    const currentTransport = revalidate;
    revalidate = async () => (!currentTransport || await currentTransport())
      && Boolean(await verifyPermission(rule.action, resource));
  }
  if (preview) {
    if (revalidate && !await revalidate()) refuseContract('unauthenticated');
    const decision = await accessService.explain({ ctx, action: rule.action, resource, operationId });
    if (decision.effect !== 'allow' || decision.conditional) refuseContract(decision.reason);
    return decision;
  }
  return accessService.runAuthorized({ ctx, action: rule.action, resource, operationId, revalidate }, invoke);
}
