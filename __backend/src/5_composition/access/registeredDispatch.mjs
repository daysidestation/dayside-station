import { isDeepStrictEqual } from 'node:util';
import { stationBootstrapPolicy } from '#apps/auth/ActionCatalog.mjs';

// Reserved for the existing server-owned resource/identity checks. There is
// no generic effect dispatcher for these registrations. Only the handler can
// resolve individual records, even when the household router itself is known.
export const unresolvedRegisteredResource = () => null;
export const learningAssetPolicy = 'learning-asset-visibility';

// Calendar resolves each household separately. The other household routers
// use the installation's primary household for both reads and writes.
export const routerServesHousehold = (owner, householdId, primary) => owner === 'calendar' || householdId === primary;

// Learning asset visibility uses the existing mounted learningAssetBinding.
export function conditionalLearningPermission(permission, action) {
  return permission.id === 'learning.read' && permission.owner === '__capabilities/learning'
    && permission.resourceType === 'learning-asset' && permission.scope === 'household'
    && permission.resolver === registeredResolver && !permission.sharedWith && !permission.defaultRoles.length
    && isDeepStrictEqual(permission.effects, ['read']) && permission.sensitive === true
    && action?.id === 'learning.read' && action.scope === 'household' && action.authority === null
    && action.relationship === null && isDeepStrictEqual([...action.callerKinds].sort(), ['account', 'anonymous'])
    && isDeepStrictEqual(action.surfaces, ['browser']) && isDeepStrictEqual([...action.proof].sort(), ['open', 'session']);
}

// Only these existing device bootstrap operations can carry an anonymous/open
// command permission. The checked handler still verifies the claim or key proof.
export function conditionalStationPermission(permission, action) {
  return permission.id === 'device.enrollment.write' && permission.owner === '__backend'
    && permission.serviceId === 'device' && permission.resourceType === 'device' && permission.scope === 'system'
    && permission.resolver === registeredResolver && !permission.sharedWith && !permission.browserEntryOwners
    && !permission.defaultRoles.length && isDeepStrictEqual(permission.effects, ['read', 'write', 'provision'])
    && permission.sensitive === true && action?.id === permission.id && action.scope === 'system'
    && action.authority === null && action.relationship === null && action.policyDomain === null && !action.checks.length
    && isDeepStrictEqual(action.callerKinds, ['anonymous']) && isDeepStrictEqual(action.surfaces, ['browser'])
    && isDeepStrictEqual(action.proof, ['open']);
}

export function conditionalOpenPermission(permission, action) {
  return conditionalLearningPermission(permission, action) || conditionalStationPermission(permission, action);
}

function matchesConditionalPolicy(operation, binding) {
  const station = stationBootstrapPolicy(binding.operation);
  if (station) {
    return binding.conditionalPolicy === station && operation.registeredDispatch.conditionalPolicy === station
      && operation.owner === '__backend' && operation.action === 'device.enrollment.write'
      && binding.surfaceId === 'http.device' && binding.channel === 'http' && binding.owner === 'device'
      && binding.kind === 'command' && binding.effectTarget === operation.action && !binding.projectionId;
  }
  if (!operation.registeredDispatch.conditionalPolicy && !binding.conditionalPolicy) return true;
  return operation.registeredDispatch.conditionalPolicy === learningAssetPolicy && binding.conditionalPolicy === learningAssetPolicy
    && operation.owner === '__capabilities/learning' && operation.action === 'learning.read'
    && binding.surfaceId === 'http.learning' && binding.owner === 'learning'
    && binding.kind === 'data' && binding.projectionId === 'learning.read.response'
    && /^(GET|HEAD) \/api\/v1\/learning\/images\/(voice\/)?:id$/.test(binding.operation);
}

export function matchesStationObservation(operation, observation) {
  const policy = stationBootstrapPolicy(operation.operation);
  return Boolean(policy && operation.registeredDispatch?.conditionalPolicy === policy
    && observation?.stationIngress === true && observation.sourceOwner === '__backend' && observation.source === '__backend/src/4_api/v1/routers/device.mjs'
    && matchesRegisteredDispatch(operation, observation.mountedBinding)
    && matchesRegisteredDispatch(operation, observation.registeredBinding));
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

// The transport itself determines the service-only action constraints. A
// declaration cannot turn a local key or delegated pin into a role grant.
export function validWorkloadPermission(operation, permission) {
  const job = operation.channel === 'job';
  return permission.scope === (job ? 'person' : 'system')
    && permission.resolver === 'registered.dispatch' && permission.defaultRoles.length === 0
    && isDeepStrictEqual(permission.callerKinds, ['service'])
    && isDeepStrictEqual(permission.surfaces, [job ? 'job' : 'service'])
    && isDeepStrictEqual(permission.proof, ['service'])
    && !permission.authority && !permission.relationship && !permission.policyDomain && !permission.checks?.length;
}

// Derive the dispatch target from the installed selector and its real command
// kind. The declaration must agree with this evidence before it may register.
export function workloadBindingEvidence(row) {
  const job = row.channel === 'job';
  const kind = job ? 'command' : row.workloadKind;
  const action = row.workloadAction;
  if (!['data', 'command'].includes(kind) || row.workloadKind !== kind || typeof action !== 'string') return null;
  return { surfaceId: job ? 'delegated-job' : 'local-operator-cli', channel: row.channel, operation: row.operation,
    owner: row.workloadOwner, action, kind, projectionId: kind === 'data' ? action + '.result' : null,
    effectTarget: kind === 'command' ? job ? 'job.' + row.operation.replace(':', '.') : action : null };
}

export function matchesWorkloadObservation(operation, observation) {
  const review = operation.registeredDispatch;
  const evidence = observation && workloadBindingEvidence(observation);
  return Boolean(evidence && matchesRegisteredDispatch(operation, evidence) && review?.workloadAuthority && observation?.workloadAuthority === review.workloadAuthority
    && observation.source === review.source && observation.sourceOwner === operation.owner
    && observation.workloadOwner === review.owner && observation.workloadAction === operation.action
    && (review.workloadAuthority !== 'scheduler' || review.workloadExecutor === observation.workloadExecutor && typeof review.workloadExecutor === 'string')
    && (operation.channel !== 'cli' || typeof observation.workloadListenerConfigured === 'boolean'
      && typeof observation.workloadListenerListening === 'boolean'
      && (!observation.workloadListenerListening || observation.workloadListenerConfigured)));
}

// These policies describe distinct existing socket authority boundaries.
export function matchesSocketObservation(operation, row) {
  const policy = operation.registeredDispatch?.socketPolicy;
  if (operation.channel !== 'ws' || operation.owner !== '__backend'
      || row?.sourceOwner !== '__backend' || row.source !== '__backend/src/5_composition/access/scopedSocketAccess.mjs'
      || !policy || row.socketPolicy !== policy
      || operation.resourceType && operation.resourceType !== row.socketResourceType || !matchesRegisteredDispatch(operation, row.mountedBinding)) return false;
  const { action, operation: selector } = operation;
  if (policy.startsWith('lesson-')) {
    const command = policy === 'lesson-command';
    const expected = command ? 'publish' : policy === 'lesson-interest' ? 'subscribe' : 'deliver';
    if (selector === expected + ' instruct.media.v1') return row.socketResourceType === 'router'
      && operation.registeredDispatch.owner === 'instruct' && (command
        ? action === 'instruct.media.write' && operation.registeredDispatch.effectTarget === action
        : action === 'instruct.media.read' && operation.registeredDispatch.projectionId === 'instruct.media.signaling');
    if (selector === expected + ' instruct.participant.v1') return row.socketResourceType === 'router'
      && operation.registeredDispatch.owner === 'instruct' && (command
        ? action === 'instruct.participant.write' && operation.registeredDispatch.effectTarget === action
        : action === 'instruct.participant.read' && operation.registeredDispatch.projectionId === 'instruct.participant.assignments');
    if (action === 'instruct.guidance.write') return command && selector === 'publish instruct.activity.v1'
      && row.socketResourceType === 'router' && operation.registeredDispatch.owner === 'instruct'
      && operation.registeredDispatch.effectTarget === action;
    if (action === 'instruct.activity.read') return !command && selector === expected + ' instruct.activity.v1'
      && row.socketResourceType === 'router' && operation.registeredDispatch.owner === 'instruct'
      && operation.registeredDispatch.projectionId === 'instruct.activity.status';
    return selector === expected + ' instruct.v1' && row.socketResourceType === 'router'
      && operation.registeredDispatch.owner === 'instruct' && (command
        ? action === 'instruct.direct.write' && operation.registeredDispatch.effectTarget === action
        : action === 'instruct.observe.read' && operation.registeredDispatch.projectionId === 'instruct.live.snapshot');
  }
  if (policy === 'session' || policy === 'interest') return action === 'access.sessions.self'
    && row.socketResourceType === 'sessions' && (policy === 'session' ? selector === 'upgrade /ws' : selector.startsWith('subscribe '));
  if (policy === 'queue-command' || policy === 'queue-delivery') return action === 'media.queue'
    && row.socketResourceType === 'media' && selector === (policy === 'queue-command' ? 'publish media:command' : 'deliver media:queue');
  return policy === 'projection' && selector.startsWith('deliver ') && operation.registeredDispatch.kind === 'data';
}

function validSocketPermission(operation, permission, observation) {
  const self = operation.action === 'access.sessions.self';
  const lesson = operation.registeredDispatch.socketPolicy.startsWith('lesson-') && !['instruct.activity.read', 'instruct.guidance.write', 'instruct.participant.read', 'instruct.media.read', 'instruct.media.write', 'instruct.participant.write'].includes(operation.action);
  const command = ['media.queue', 'instruct.direct.write', 'instruct.guidance.write', 'instruct.media.write', 'instruct.participant.write'].includes(operation.action);
  return permission.resolver === (self ? 'browser.sessions' : registeredResolver)
    && permission.resourceType === observation.socketResourceType && permission.scope === (self ? 'person' : 'household')
    && permission.sensitive === true && permission.relationship === (self ? 'subject' : undefined)
    && isDeepStrictEqual(permission.callerKinds, ['account']) && isDeepStrictEqual(permission.surfaces, ['browser'])
    && isDeepStrictEqual(permission.proof, ['session']) && (lesson ? permission.authority === 'admin' : !permission.authority)
    && !permission.policyDomain && !permission.checks?.length
    && isDeepStrictEqual(permission.effects, command ? ['read', 'write', 'execute'] : ['read']);
}

// A registered handler checks its own records, so a default role may reach only
// an ordinary household operation called over HTTP by a signed-in person.
function reviewedDefaults(operation, permission) {
  return !permission.defaultRoles.length || operation.channel === 'http' && permission.scope === 'household'
    && permission.sensitive === false && !permission.authority && !permission.relationship
    && !permission.policyDomain && !permission.checks?.length
    && permission.callerKinds?.includes('account') && permission.proof?.includes('session')
    && !permission.proof.includes('open') && !permission.defaultRoles.includes('member');
}

export function reviewedRegistration(operation, permission, observation, binding, action) {
  if (!matchesRegisteredDispatch(operation, binding) || !observation?.observed || observation.ambiguous
      || observation.unboundTerminal || observation.legacyOperation
      || !isDeepStrictEqual(observation.registeredBinding, registeredBindingDTO(binding))
      || !isDeepStrictEqual(observation.mountedBinding, registeredBindingDTO(binding))
      || observation.action !== operation.action || !permission || !action
      || operation.channel !== 'ws' && permission.resolver !== registeredResolver || !reviewedDefaults(operation, permission)
      || permission.scope !== action.scope || !permission.proof || !permission.callerKinds || !permission.surfaces) return false;
  // Ownership comes from the mounted source. A registration label cannot
  // override that source's owner or replace missing ownership evidence.
  if (action.proof.includes('open') && (!binding.conditionalPolicy || !conditionalOpenPermission(permission, action))) return false;
  if (binding.conditionalPolicy === learningAssetPolicy && (!conditionalLearningPermission(permission, action)
      || observation.source !== '__capabilities/learning/server/api/lessons.mjs')) return false;
  if (binding.conditionalPolicy && binding.conditionalPolicy !== learningAssetPolicy
      && (!conditionalStationPermission(permission, action) || !matchesStationObservation(operation, observation))) return false;
  if (['cli', 'job'].includes(operation.channel)) {
    if (!validWorkloadPermission(operation, permission) || !matchesWorkloadObservation(operation, observation)) return false;
  } else if (operation.registeredDispatch.workloadAuthority || operation.registeredDispatch.source) return false;
  if (operation.channel === 'ws') {
    if (!matchesSocketObservation(operation, observation) || !validSocketPermission(operation, permission, observation)) return false;
  } else if (operation.registeredDispatch.socketPolicy) return false;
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
