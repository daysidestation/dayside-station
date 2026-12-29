import { isDeepStrictEqual } from 'node:util';

// The baseline checker needs Node's ESM resolution in this package scope.
export function resolveBrowserPolicyImport(specifier) {
  return import.meta.resolve(specifier);
}

// The browser entry catalog describes the shell's existing access boundary.
// A shell declaration cannot dispatch an API effect.
const policies = Object.freeze({
  instruct: ['instruct.enter', 'protected', 'app', 'household', ['session']],
  admin: ['admin.enter', 'protected', 'app', 'household', ['session']],
  'finance-household': ['finance.enter', 'protected', 'app', 'household', ['session']],
  'personal-settings': ['access.sessions.self', 'protected', 'sessions', 'person', ['session']],
  personal: ['browser.personal.view', 'protected', 'person', 'person', ['session']],
  shared: ['browser.shared.view', 'protected', 'app', 'household', ['session', 'device']],
  redirect: ['browser.redirect.view', 'public', 'app', 'system', ['open']],
  'setup-only': ['browser.setup-only.view', 'public', 'app', 'system', ['open']],
  public: ['browser.public.view', 'public', 'app', 'system', ['open']],
  'development-only': ['browser.development-only.blank', 'refused', 'app', 'system', ['open']],
  unavailable: ['browser.unavailable.blank', 'refused', 'app', 'system', ['open']],
});

// The built renderer is independent of its declaration. Only these reviewed
// entry boundaries can classify a top-level route; nested admin entries also
// require the actual parent AuthGate.
export const adminBrowserRender = 'SetupCheck>AuthGate:admin:scopedOnly=false:legacy=default:AdminApp';

export function browserRenderPolicy(render, { nestedAdmin = false, screenApp = false, developmentOnly = false } = {}) {
  if (nestedAdmin) return typeof render === 'string' && render.length ? 'admin' : null;
  if (screenApp) return render === 'ScreenAppRegistry' ? 'shared' : null;
  if (render === adminBrowserRender) return 'admin';
  if (typeof render !== 'string' || !render.startsWith('SetupCheck>')) return null;
  render = render.slice('SetupCheck>'.length);
  if (developmentOnly) return ['developmentRoute:React.Suspense', 'developmentRoute:FilterPoc'].includes(render) ? 'development-only' : null;
  switch (render) {
    case 'AuthGate:instruct:scopedOnly=true:legacy=default:InstructApp': return 'instruct';
    case 'AuthGate:auto:scopedOnly=false:legacy=React.Fragment:AutoApp': return 'admin';
    case 'AuthGate:finance:scopedOnly=false:legacy=React.Fragment:FinanceApp': return 'finance-household';
    case 'AuthGate:settings:scopedOnly=true:legacy=default:PersonalSessions': return 'personal-settings';
    case 'PhoneServiceAuth':
    case 'MediaRedirect':
    case 'FeedApp': return 'personal';
    case 'OfficeRedirect':
    case 'SchoolDeepLinkRedirect':
    case 'AppDirectRoute':
    case 'TVRedirect':
    case 'LiveStreamApp':
    case 'FitnessApp':
    case 'PianoApp':
    case 'WebSocketProvider':
    case 'ScreenRoute':
    case 'TabletKidPage':
    case 'LessonPhone':
    case 'PartyGamesHost':
    case 'PartyGamesVerifier': return 'shared';
    case 'Navigate': return 'redirect';
    case 'SetupPage': return 'setup-only';
    case 'StationEntry':
    case 'InviteAccept':
    case 'ConnectApp': return 'public';
    case 'Blank':
    case 'NotFound': return 'unavailable';
    default: return null;
  }
}

export function browserGuardSelector(row) {
  return row.channel === 'spa' && (row.surfaceId === 'admin' && row.operation === '/admin/*'
    || row.surfaceId === 'finance-household' && ['/budget', '/finances'].includes(row.operation));
}

export function matchesBrowserRegistration(operation, binding) {
  return Boolean(operation.browserEntry?.retainRegistration && browserGuardSelector(operation)
    && binding && binding.channel === 'spa' && operation.surfaceId === binding.surfaceId
    && operation.operation === binding.operation && operation.action === binding.action
    && binding.owner === binding.surfaceId && binding.kind === 'data'
    && binding.projectionId === binding.action + '.browser' && binding.effectTarget === null);
}

// Validate review data before generation as well as during independent
// inspection. Only the latter can verify actual mounts, grants and bindings.
export function validBrowserEntryMetadata(operation) {
  const review = operation.browserEntry;
  const policy = policies[operation.surfaceId];
  return Boolean(review && policy
    && (!Object.hasOwn(review, 'retainRegistration') || typeof review.retainRegistration === 'boolean')
    && Boolean(review.retainRegistration) === browserGuardSelector(operation)
    && isDeepStrictEqual(policy, [operation.action, operation.access, review.resourceType, review.scope, review.proof]));
}

export function validBrowserEntry(operation, observation, permission, action, binding) {
  const review = operation.browserEntry;
  if (!review || operation.owner !== 'frontend' || operation.channel !== 'spa' || operation.variant
      || operation.selector || operation.registeredDispatch || operation.additionalActions?.length
      || !observation?.observed || observation.ambiguous || !operation.reason
      || observation.browserRender !== review.render
      || browserRenderPolicy(observation.browserRender, { nestedAdmin: observation.browserParent === '/admin/*',
        screenApp: observation.operation.startsWith('screen-app:'), developmentOnly: observation.developmentOnly }) !== operation.surfaceId
      || observation.developmentOnly !== (operation.surfaceId === 'development-only')
      || observation.action !== operation.action
      || !validBrowserEntryMetadata(operation)
      || !action || action.scope !== review.scope || !isDeepStrictEqual(action.proof, review.proof)) return false;
  if (operation.access === 'protected' && (!permission || permission.resourceType !== review.resourceType
      || permission.scope !== review.scope || !isDeepStrictEqual(permission.effects, ['read']))) return false;
  if (review.retainRegistration && (!matchesBrowserRegistration(operation, binding)
      || !matchesBrowserRegistration(operation, observation.registeredBinding))) return false;
  return true;
}

export function browserPermissionReference(operation, permission) {
  return Boolean(operation.browserEntry && operation.channel === 'spa' && operation.access === 'protected'
    && permission?.browserEntryOwners?.includes(operation.owner)
    && operation.permissionRef?.owner === permission.owner
    && operation.permissionRef.action === permission.id && operation.action === permission.id);
}

export const browserEntryResolvers = Object.freeze({
  // Shared shell IDs arise from the server's screen/application context;
  // discovery has no verified specific app target.
  'browser.entry': () => null,
  'browser.personal': ctx => ctx?.membership?.personId && { type: 'person', id: ctx.membership.personId,
    ownerId: ctx.membership.personId, householdId: ctx.householdId } || null,
  'browser.instruct': ctx => ctx?.householdId ? { type: 'app', id: 'instruct', householdId: ctx.householdId } : null,
  'browser.finance': ctx => ctx?.householdId ? { type: 'app', id: 'finance', householdId: ctx.householdId } : null,
  'browser.sessions': ctx => ctx?.membership?.personId && { type: 'sessions', id: ctx.householdId,
    ownerId: ctx.membership.personId, householdId: ctx.householdId } || null,
});
