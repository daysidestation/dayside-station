import { isDeepStrictEqual } from 'node:util';

// Reserved for the existing server-owned resource/identity checks. There is
// no generic effect dispatcher for these registrations. Discovery can only
// report an unresolved target because the original handler owns its resolution.
export const unresolvedRegisteredResource = () => null;
export const learningAssetPolicy = 'learning-asset-visibility';

// This is the sole reviewed conditional open policy. The surface attestation
// can only originate from the actual learningAssetBinding in inheritedHttp.
export function conditionalLearningPermission(permission, action) {
  return permission.id === 'learning.read' && permission.owner === '__capabilities/learning'
    && permission.resourceType === 'learning-asset' && permission.scope === 'household'
    && permission.resolver === registeredResolver && !permission.sharedWith && !permission.defaultRoles.length
    && isDeepStrictEqual(permission.effects, ['read']) && permission.sensitive === true
    && action?.id === 'learning.read' && action.scope === 'household' && action.authority === null
    && action.relationship === null && isDeepStrictEqual([...action.callerKinds].sort(), ['account', 'anonymous'])
    && isDeepStrictEqual(action.surfaces, ['browser']) && isDeepStrictEqual([...action.proof].sort(), ['open', 'session']);
}

function matchesConditionalPolicy(operation, binding) {
  if (!operation.registeredDispatch.conditionalPolicy && !binding.conditionalPolicy) return true;
  return operation.registeredDispatch.conditionalPolicy === learningAssetPolicy && binding.conditionalPolicy === learningAssetPolicy
    && operation.owner === '__capabilities/learning' && operation.action === 'learning.read'
    && binding.surfaceId === 'http.learning' && binding.owner === 'learning'
    && binding.kind === 'data' && binding.projectionId === 'learning.read.response'
    && /^(GET|HEAD) \/api\/v1\/learning\/images\/(voice\/)?:id$/.test(binding.operation);
}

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
    && (review.effectTarget ?? null) === (binding.effectTarget ?? null)
    && matchesConditionalPolicy(operation, binding));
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
  if (action.proof.includes('open') && (!binding.conditionalPolicy || !conditionalLearningPermission(permission, action))) return false;
  if (binding.conditionalPolicy && (!conditionalLearningPermission(permission, action)
      || observation.source !== '__capabilities/learning/server/api/lessons.mjs')) return false;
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
