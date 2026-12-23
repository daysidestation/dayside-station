import { currentRequestContext } from '#system/runtime/requestContext.mjs';
import { ResourceRef } from '#domains/access/value-objects/ResourceRef.mjs';
import { ApplicationError } from '#apps/common/errors/ApplicationError.mjs';

// Only adapters reviewed for scoped effect contexts can accept an assumption.
export const supportsExplorerAssumption = parent => parent.surfaceId === 'http.access' && parent.channel === 'http'
  && ['GET /api/v1/admin/api-explorer/catalog', 'HEAD /api/v1/admin/api-explorer/catalog'].includes(parent.operation);

export const contractParentKey = ({ surfaceId, channel, operation }) => JSON.stringify([surfaceId, channel, operation]);

export function refuseContract(reason = 'forbidden', evaluated = null) {
  const code = evaluated?.effect === 'unavailable' ? evaluated.reason
    : evaluated?.effect === 'challenge' ? 'approval_required' : 'forbidden';
  const error = new ApplicationError('Access refused', { code });
  error.accessDecision = Object.freeze({
    effect: evaluated?.effect ?? 'deny', reason, policyRevision: evaluated?.policyRevision ?? null,
  });
  throw error;
}

// A migrated parent reserves every selector, including unknown selectors. Only
// an independently retained legacy binding may use the existing dispatch path.
export function contractBinding(catalog, key) {
  const contract = catalog.contractOperation(key);
  if (contract?.registeredDispatch) {
    const registered = catalog.registeredDispatchSurface(key);
    return registered ? { legacy: registered } : null;
  }
  if (contract) return { contract };
  if (catalog.contractVariants(key).length) return null;
  const legacy = catalog.surface(key);
  return legacy ? { legacy } : null;
}

/** Name the reached operation on the request, so every decision it causes can be found by it. */
export function noteOperation(catalog, selector) {
  const [rule] = catalog.contractVariants(selector);
  if (rule?.registeredDispatch) currentRequestContext()?.noteOperation?.(rule.operationId);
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
  operationId = null, revalidate = null, preview = false, verifyPermission = null, assumption = null }) {
  const rule = key && catalog.contractOperation(key);
  if (['spa', 'ws'].includes(key?.channel) || rule?.registeredDispatch) refuseContract('unknown_operation');
  const run = (binding, effect) => {
    const telemetryTrace = accessService.telemetry?.start({ operationId: rule?.operationId, mode: preview ? 'simulation' : 'live' });
    const dispatch = () => dispatchPermission({ binding, ctx, input, resolve, invoke: effect,
      accessService, catalog, operationId, revalidate, preview, verifyPermission, telemetryTrace, assumption });
    return telemetryTrace ? telemetryTrace.run(dispatch, effectDecision) : dispatch();
  };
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

// Some effect handlers return typed refusals rather than throwing. Project
// only their bounded outcome, never the response payload or exception text.
function effectDecision(result) {
  if (result?.ok !== false) return undefined;
  switch (result.status) {
    case 'CONFIRMATION_REQUIRED': return { effect: 'challenge', reason: 'approval_required' };
    case 'PROOF_REFUSED': return { effect: 'deny', reason: 'unauthenticated' };
    case 'UNLOCK_REQUIRED':
    case 'NOT_ADMIN': return { effect: 'deny', reason: 'forbidden' };
    case 'FAILED': return { effect: 'unavailable', reason: 'effect_failed' };
    default: return { effect: 'deny', reason: 'effect_refused' };
  }
}

async function dispatchPermission({ binding: rule, ctx, input, resolve, invoke, accessService, catalog,
  operationId, revalidate, preview, verifyPermission, telemetryTrace, assumption }) {
  if (assumption && (preview || verifyPermission || rule?.access !== 'protected' || rule.scope === 'system')) refuseContract();
  if (rule?.access === 'refused') refuseContract();
  if (!rule || !['public', 'protected'].includes(rule.access)) refuseContract('unknown_operation');
  if (rule.access === 'public') {
    telemetryTrace?.record({ effect: 'allow', reason: 'public' });
    return preview ? undefined : invoke();
  }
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
  if (assumption) {
    const issuer = ctx;
    const currentTransport = revalidate;
    ctx = await assumption.resolve({ identity: issuer, resource, action: rule.action });
    if (!ctx || !ctx.assumption.actions.includes(rule.action)) refuseContract();
    // Keep the issuer's original transport pin and re-resolve the handle at
    // the effect boundary. An unavailable assumption cannot fall back to it.
    revalidate = async () => (!currentTransport || await currentTransport())
      && Boolean(await assumption.resolve({ identity: issuer, resource, action: rule.action }));
  }
  if (verifyPermission) {
    const principal = await verifyPermission(rule.action, resource);
    if (!principal) refuseContract('forbidden');
    ctx = { ...ctx, credentialGrants: principal.grants };
    const currentTransport = revalidate;
    revalidate = async () => {
      if (currentTransport && !await currentTransport()) return false;
      const current = await verifyPermission(rule.action, resource);
      return Boolean(current) && principal.grants.every(grant => !grant.workloadBinding
        || current.grants.some(row => row.id === grant.id && row.workloadBinding === grant.workloadBinding));
    };
  }
  if (preview) {
    if (revalidate && !await revalidate()) refuseContract('unauthenticated');
    const decision = await accessService.explain({ ctx, action: rule.action, resource, operationId, telemetryTrace });
    if (decision.effect !== 'allow') refuseContract(decision.reason, decision);
    if (decision.conditional) refuseContract('conditional', { ...decision, effect: 'deny' });
    return decision;
  }
  return accessService.runAuthorized({ ctx, action: rule.action, resource, operationId, revalidate, telemetryTrace }, invoke);
}
