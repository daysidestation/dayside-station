import { isDeepStrictEqual } from 'node:util';

// Reserved for the existing server-owned resource/identity checks. There is
// no generic effect dispatcher for these registrations. Discovery can only
// report an unresolved target because the original handler owns its resolution.
export const unresolvedRegisteredResource = () => null;
export const registeredResolver = 'registered.dispatch';

export function matchesRegisteredDispatch(operation, binding) {
  const review = operation?.registeredDispatch;
  return Boolean(review && binding && operation.access === 'protected' && !operation.variant
    && !operation.selector && !operation.additionalActions?.length
    && operation.surfaceId === binding.surfaceId && operation.channel === binding.channel
    && operation.operation === binding.operation && !binding.variant
    && operation.action === binding.action && review.owner === binding.owner
    && review.kind === binding.kind && ['data', 'command'].includes(binding.kind)
    && (review.projectionId ?? null) === (binding.projectionId ?? null)
    && (review.effectTarget ?? null) === (binding.effectTarget ?? null));
}

export function registeredBindingDTO(binding) {
  if (!binding) return null;
  const { operationIdFor: _operationIdFor, ...dto } = binding;
  return dto;
}

export function reviewedRegistration(operation, permission, observation, binding, action) {
  if (!matchesRegisteredDispatch(operation, binding) || !observation?.observed || observation.ambiguous
      || observation.unboundTerminal || observation.legacyOperation
      || !isDeepStrictEqual(observation.registeredBinding, registeredBindingDTO(binding))
      || !isDeepStrictEqual(observation.mountedBinding, registeredBindingDTO(binding))
      || observation.action !== operation.action || !permission || !action
      || permission.resolver !== registeredResolver || permission.defaultRoles.length
      || permission.scope !== action.scope || !permission.proof || !permission.callerKinds || !permission.surfaces) return false;
  // Ownership comes from the mounted source. A registration label cannot
  // override that source's owner or replace missing ownership evidence.
  if (operation.owner !== observation.sourceOwner || !observation.source?.startsWith(operation.owner + '/')) return false;
  return binding.kind === 'data' ? permission.effects.includes('read')
    : permission.effects.some(effect => effect !== 'read');
}


// The permission's canonical owner explicitly reviews each importing owner,
// and each importing operation names that canonical owner and action.
export function matchesPermissionReference(operation, permission) {
  if (!permission) return false;
  if (operation.owner === permission.owner) return !operation.permissionRef;
  return Boolean(operation.registeredDispatch && permission.resolver === registeredResolver
    && permission.sharedWith?.includes(operation.owner)
    && operation.permissionRef?.owner === permission.owner
    && operation.permissionRef.action === permission.id && operation.action === permission.id);
}
