import { createHash } from 'node:crypto';
import { MembershipDirectory } from '#apps/auth/MembershipDirectory.mjs';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { AccessTelemetry } from '#apps/auth/AccessTelemetry.mjs';
import { AccessWarnings } from '#apps/auth/AccessWarnings.mjs';
import { Grant } from '#domains/access/value-objects/Grant.mjs';
import { resolveScope } from '#domains/access/services/HouseholdResolution.mjs';
import { loadContractManifests } from '#system/config/apiContractLoader.mjs';
import { runWithRequestContext } from '#system/runtime/requestContext.mjs';
import { personalAccess } from '#api/middleware/personalAccess.mjs';
import { scopedAccountAccess } from '#api/v1/routers/scopedSessions.mjs';
import { isSignInPath, roomAccess, roomOperation, roomResource } from '#api/middleware/screenIdentityResolver.mjs';
import { isAdminPath } from '#api/middleware/sensitiveBrowserAccess.mjs';
import { bearer, readService, serviceHouseholdMatches } from '#api/middleware/serviceAccess.mjs';
import { ServiceCredentialRegistry } from '#apps/auth/ServiceCredentialRegistry.mjs';
import { NodeServiceCredentialSecrets, YamlServiceCredentialStore } from '#adapters/auth/YamlServiceCredentialStore.mjs';
import { serviceFacts } from './workloads.mjs';
import { BACKGROUND_SERVICES } from '#apps/auth/backgroundService.mjs';
import { liveSend, liveSendRefusal, liveTopicRefusal } from '#apps/auth/liveTopics.mjs';
import { sharedScreenArea, sharedScreenAreas } from '#apps/auth/sharedScreen.mjs';
import { starterPolicy } from '#apps/auth/starterPolicy.mjs';
import { liveSetting } from '#apps/auth/accessMode.mjs';
import { activeServerContracts, createAccessFoundation, installedContracts, selectedContractManifests } from './foundation.mjs';
import { listsAssignmentTargets, targetRoleExists } from './policyAdministration.mjs';
import { nfcContracts } from './deviceDispatch.mjs';
import { nativeWarningRules, previewNativePermission } from './nativeWarningRules.mjs';
import { matchingAction, mountedPermissions } from './contractCatalog.mjs';
import { publicPlatform } from './inheritedHttp.mjs';
import { expandContractManifest } from './contractManifest.mjs';
import { installedOperationIds, operationIdFor } from './warningOperations.mjs';
import { inventory } from './operationInventory.mjs';
import * as sharedScreenPolicy from '#apps/auth/sharedScreen.mjs';
import * as backgroundServicePolicy from '#apps/auth/backgroundService.mjs';

/**
 * Warning mode: judge every API request by the full access rules, let today's
 * checks decide, and log what the rules would have refused.
 *
 * The judge has its own catalog, evaluator and answer object. It writes
 * nothing, spends no approval and cannot delay or fail a request. Until the
 * household has a member list and a saved policy, it uses the ones the
 * migration would propose. __docs/reference/iam/warning-mode.md
 */
const minute = 60_000;

export function cached(clock, lifetimeMs, read) {
  const kept = new Map();
  const current = key => {
    const entry = kept.get(key);
    if (entry && clock() - entry.at < lifetimeMs) return entry.value;
    const value = read(key);
    kept.set(key, { at: clock(), value });
    return value;
  };
  current.forget = () => kept.clear();
  return current;
}

/** The rules as they would apply, reading live data and writing none. */
const meetingActions = new Set(['device.meetings.read', 'device.meetings.join']);
const deviceContractRecords = ['auth/nfc-contract-active', 'auth/nfc-contract-review'];

/**
 * Says whether a route will be left without a contract. With contracts on, enforcement
 * refuses whatever no installed contract declares, and the device contract is installed
 * only once its review is filed. Until then just its two meeting permissions are.
 * __docs/reference/iam/api-contracts.md
 */
export function routesWithoutContract({ dataService, clock, contractsOn = () => process.env.DAYSIDE_IAM_CONTRACTS === '1',
  manifests = () => loadContractManifests(nfcContracts.owners), expand = expandContractManifest }) {
  let routes;
  // What cannot be read is taken as filed: a warning must be something that was seen.
  const filed = cached(clock, 5000, () => {
    try { return deviceContractRecords.some(path => dataService.system.readStrictEntry(path).found); } catch { return true; }
  });
  const declared = () => {
    try {
      return new Set(manifests().flatMap(manifest => expand(manifest).declaration?.operations ?? [])
        .filter(entry => !meetingActions.has(entry.action)).map(entry => entry.operation));
    } catch { return new Set(); }
  };
  return operation => {
    if (!contractsOn() || filed('device')) return false;
    routes ??= declared();
    return routes.has(operation);
  };
}

// A key the phone was enrolled with. The token an older build holds is not one, and enforcement refuses it.
const enrolledKey = /^Bearer dlsc1~\S+$/;

// Discovery sees every declaration. Only the adapters actually selected for a
// scoped installation can provide a native warning preview. Never call onInstall.
export function installedWarningBindings(manifests, { configService, dataService, clock, enabled, readMounts }) {
  const byOwner = new Map(manifests.filter(row => row && !row.invalid).map(row => [row.owner, row]));
  const selected = cached(clock, 5000, () => {
    try {
      const primary = configService.getDefaultHouseholdId();
      const registry = activeServerContracts({ primary, dataService, enabled, scopedHouseholds: [primary] });
      const load = owners => owners.map(owner => byOwner.get(owner)).filter(Boolean);
      const { manifests: installed } = selectedContractManifests(registry, load);
      return { native: nativeWarningRules(installed, registry.httpAdapters), installed };
    } catch { return null; }
  });
  return {
    nativeWarningFor: (rule, operation) => rule?.nativeContract ? selected('registry')?.native(rule, operation) : null,
    targetRoleExists(catalog, policy, roleId) {
      const active = selected('registry');
      if (!active) return null;
      const exists = permissions => targetRoleExists({ action: id => catalog.action(id), permissions: () => permissions }, policy, roleId);
      // A role with no assignable action even in the full selection cannot
      // gain one by removing unmounted operations.
      active.all ??= active.installed.flatMap(m => m.permissions);
      if (!exists(active.all)) return false;
      if (!active.mounted) {
        const capture = readMounts?.();
        if (!capture?.mounted?.length) return null;
        active.complete = capture.opaque?.length === 0;
        active.mounted = mountedPermissions(active.installed, inventory(capture).rows);
      }
      // One observed permission suffices. Only infer absence from a complete
      // survey. A failed reader cannot establish that a role is unusable.
      if (exists(active.mounted)) return true;
      return active.complete ? false : null;
    },
  };
}

/**
 * A digest of the operations and permissions that Warn judges by. Its prefix
 * keeps it apart from the enforced catalog's version, which also covers mounted
 * routes and documentation. The two are never equal and are not to be compared.
 */
export function declaredCatalogVersion(manifests) {
  const canonical = value => Array.isArray(value) ? value.map(canonical)
    : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(name => [name, canonical(value[name])])) : value;
  const rows = manifests.flatMap(({ operations = [], permissions = [] }) => [...operations, ...permissions])
    .map(row => JSON.stringify(canonical(row))).sort();
  return 'warn-' + createHash('sha256').update(rows.join('\n')).digest('hex').slice(0, 16);
}

export function createJudgeRuntime({ configService, dataService, clock }) {
  const primary = configService.getDefaultHouseholdId();
  const foundation = createAccessFoundation({ configService, dataService, clock, logger: null,
    contractRegistry: installedContracts, deferContractInstall: true, skipRetiredGrants: true });
  const { catalog } = foundation;
  // Kept as briefly as the policy: Admin changes a person's place, and a warning by the place they just left is a false one.
  const memberships = { read: cached(clock, 5000, id => foundation.memberships.read(id) ?? foundation.importer.proposedRoster(id)) };
  const directory = new MembershipDirectory({ memberships, householdExists: id => configService.householdExists(id) });
  let proposal;
  const proposed = householdId => {
    proposal ??= starterPolicy(catalog.inventory());
    const { schema, revision, grants } = householdId === null ? proposal.installation : proposal.household;
    return { householdId, schema, revision, grants: grants.map(row => new Grant(row)), bindings: [], groupProfiles: [],
      roles: [], assignments: [], groups: [], ...(householdId === null ? {} : { installationRevision: 1, installationLimits: [] }) };
  };
  const readPolicy = cached(clock, 5000, householdId => {
    const saved = foundation.policies.readForDecision(householdId);
    return saved.revision > 0 ? saved : proposed(householdId);
  });
  const policies = { read: readPolicy, readForDecision: readPolicy };
  const accessService = new AccessService({
    catalog, policies, memberships: directory, clock, audit: () => true,
    telemetry: new AccessTelemetry({ logger: null, catalog }),
    installationAuthority: { rolesFor: accountId =>
      directory.forAccount(primary, accountId)?.roles.includes('owner') ? ['installation-owner', 'installation-admin'] : [] },
  });
  const session = Object.freeze({ id: 'warning-mode', authMethod: 'passkey', credentialRevision: null });
  let bindings;
  let catalogVersion = null;
  return {
    ...foundation, directory, policies, accessService, primary,
    /**
     * Drops the kept policy and member list, so the next read is of the files. For
     * a runtime that shows them in Admin, after a save. The judge's own is never told.
     */
    forgetKept() { readPolicy.forget(); memberships.read.forget(); },
    /** The store itself and the proposal, for seeding and for Admin's editors (seedPolicy.mjs). */
    savedPolicies: foundation.policies, proposedPolicy: proposed,
    /** Whether the household has saved a policy of its own, or is judged by the proposed one. */
    policySaved: householdId => foundation.policies.readForDecision(householdId).revision > 0,
    /**
     * Adds every declared permission, with the roles that hold it by default. A
     * full contract install is not possible here: it asks each route to prove that
     * its guard is in place, and in warning mode none is.
     */
    declarePermissions(readMounts) {
      const manifests = loadContractManifests([...new Set(installedContracts.owners)])
        .map(manifest => expandContractManifest(manifest).declaration).filter(Boolean);
      const permissions = manifests.flatMap(manifest => manifest.permissions);
      for (const permission of permissions) {
        if (!catalog.action(permission.id)) catalog.registerAction(matchingAction(catalog, permission));
      }
      catalog.permissions = () => permissions;
      catalogVersion = declaredCatalogVersion(manifests);
      bindings = installedWarningBindings(manifests, { configService, dataService, clock, readMounts });
    },
    /** The declarations judged by, or null before they are read and for live updates alone. */
    catalogVersion: () => catalogVersion,
    nativeWarningFor: (rule, operation) => bindings?.nativeWarningFor(rule, operation),
    targetRoleExists: roleId => bindings?.targetRoleExists(catalog, policies.readForDecision(primary), roleId),
    withoutContract: routesWithoutContract({ dataService, clock }),
    eligibilityConflicts: () => false,
    // Whose records they are, and no way to open them.
    personData: { personalStore: ({ ownerId, personId }) => {
      const { storageKey } = directory.member(ownerId, personId);
      return { storageKey };
    } },
    sessionStore: { resolve: () => session },
    resolveScope: input => resolveScope(input, personId => directory.member(input.origin, personId)?.householdId),
    routes: { enabledFor: () => true, boundFor: () => true, isCurrent: () => true, now: clock },
    /** The member id behind a signed-in name, for a warning to say for whom. Never a display name. */
    memberIdOf(name) {
      try { return (directory.member(primary, name) ?? directory.storageOwner(primary, name))?.personId ?? null; } catch { return null; }
    },
    /** The same person, as the new sign-in would present them. */
    identityFor(req) {
      if (req.authIdentity) return req.authIdentity;
      const name = req.user?.sub;
      const member = name ? directory.member(primary, name) ?? directory.storageOwner(primary, name) : null;
      if (!member?.accountId || member.ageClass !== 'adult') return null;
      return {
        householdId: primary, actor: { kind: 'account', id: member.accountId }, membership: member,
        session: { ...session, proofAt: clock(), expiresAt: clock() + minute },
        evidence: [{ kind: 'session', ref: session.id, expiresAt: clock() + minute }],
      };
    },
  };
}

/** Takes the place of the response, so a refusal is noted and never sent. */
function answerSheet() {
  let status = null;
  const sheet = {
    headersSent: false, locals: {},
    status(code) { status ??= code; return sheet; },
    sendStatus(code) { status ??= code; return sheet; },
    refusal: () => status !== null && status >= 400 ? status : null,
  };
  for (const name of ['set', 'setHeader', 'header', 'type', 'vary', 'json', 'send', 'end', 'once', 'on', 'removeHeader', 'cookie']) {
    sheet[name] = () => sheet;
  }
  sheet.get = sheet.getHeader = () => undefined;
  return sheet;
}

export function createJudge({ runtime, rules, appRoutes, serviceFor = async () => null, stations = null, gamingSessionNeedsHost }) {
  const { primary } = runtime;
  const { registry } = stations ?? {};
  const asScreen = registry && roomAccess({ sharedScreen: sharedScreenPolicy, registry, scopedAuth: runtime, installationHousehold: primary, appRoutes });
  const sessionOf = req => /(?:^|;)\s*__Host-dayside_station=([^;\s]+)/.exec(req.get('Cookie') ?? '')?.[1] ?? null;
  const pairedScreen = req => registry && sessionOf(req) ? registry.verifyStation(sessionOf(req), primary) : null;
  const personal = personalAccess({ scopedAuth: runtime, sessionCurrent: () => true, appRoutes });

  // A copy the checks may write on. Its own headers and address, everything else read through.
  function copyOf(req, params) {
    const identity = runtime.identityFor(req);
    const own = value => ({ value, writable: true, configurable: true, enumerable: true });
    return Object.create(req, {
      url: own(req.originalUrl.replace(/^\/api\/v1(?=\/|$)/, '') || '/'), headers: own({ ...req.headers }), params: own(params),
      authIdentity: own(identity ?? undefined), householdId: own(req.householdId ?? primary),
      verifyWorkload: own(undefined),
      user: own(identity ? { ...req.user, sub: identity.membership.personId, accountId: identity.actor.id, hid: primary, sid: identity.session.id,
        roles: identity.membership.roles } : undefined),
      screen: own(undefined), personal: own(undefined), personalAdmission: own(undefined), roomAdmission: own(undefined), accessData: own(undefined),
    });
  }

  async function passes(step) {
    const res = answerSheet();
    let passed = false;
    let failure = null;
    await step(res, error => { if (error) failure = error; else passed = true; });
    if (failure) throw failure;
    return passed && res.refusal() === null ? null : res.refusal() ?? 403;
  }

  async function adminDenied(req) {
    // The administration area has a door of its own, in front of each permission.
    if (!isAdminPath(req.path, appRoutes) || !req.authIdentity) return false;
    const decision = await runtime.accessService.authorize({ ...req.authIdentity, surface: 'browser' }, 'admin.enter',
      { type: 'app', id: 'admin', householdId: primary });
    return decision.effect !== 'allow';
  }

  async function refusalFor(rule, req) {
    if (await adminDenied(req)) return 403;
    if (rule.isPersonal) {
      const refused = await passes((res, next) => personal(req, res, next));
      if (refused) return refused;
    }
    if (rule.isRoom) {
      const room = roomOperation(req);
      if (room && req.authIdentity) {
        const decision = await runtime.accessService.authorize({ ...req.authIdentity, surface: 'browser' }, room.action,
          roomResource(room.domain, primary));
        if (decision.effect !== 'allow') return 403;
        req.roomAdmission = room.action;
      }
    }
    return passes((res, next) => rules.authorize(rule, req, res, next, () => next(), true));
  }

  return async function judge({ layer, row, req, params, observeService }) {
    const rule = rules.ruleFor(layer, req.method);
    const copy = copyOf(req, params);
    const about = {
      route: row.mountedOperation ?? row.operation, permission: rule?.action ?? null, needs: rule?.policy.callerKinds ?? null,
      caller: copy.authIdentity ? 'member' : req.user?.sub ? 'member without an account' : req.get('X-Dayside-Device') ? 'device' : 'nobody signed in',
      roles: copy.authIdentity?.membership.roles ?? null, device: req.get('X-Dayside-Device'),
      memberId: copy.authIdentity?.membership.personId ?? (req.user?.sub ? runtime.memberIdOf?.(req.user.sub) ?? null : null),
    };
    if (row.unavailable) return null;
    const selected = runtime.nativeWarningFor?.(rule, about.route)?.select(copy);
    // One address can carry several operations. Name the one this request asked for.
    if (selected) Object.assign(about, { permission: selected.entry.action, operationId: operationIdFor(selected.entry) });
    // Only the device declaration check can positively identify a pending review.
    if (runtime.withoutContract?.(about.route)) return { ...about, effect: 'refuse', reason: 'device_review_pending' };
    // Public platform handlers outside the API (such as build metadata) run before
    // the service and screen middleware mounted at /api/v1.
    if (!rule && publicPlatform(row.inheritedPolicy) && !/^\/api\/v1(?:[/?]|$)/i.test(req.originalUrl)) {
      return { ...about, effect: 'allow' };
    }
    // Finance uses the registered surface directly. Its action also explains a
    // refusal by the service or screen check, before the account check runs.
    const finance = !rule && row.surfaceId === 'finance-household';
    if (finance) Object.assign(about, { permission: runtime.catalog.surface(row).action, needs: ['account'] });
    // A key issued ahead of time is judged by the same list that enforcement uses.
    const service = await serviceFor(copy);
    if (service) {
      const operation = row.mountedOperation ?? row.operation;
      const known = { ...about, caller: 'service', device: service.id };
      if (!service.calls.some(call => call.operation === operation)) {
        return { ...known, effect: 'refuse', reason: 'not_on_the_service_list' };
      }
      if (observeService && req.householdId === primary && !req.user && !req.authIdentity && !req.screen) {
        // Match the service door's household checks, including names in the request.
        try {
          if (serviceHouseholdMatches(req, primary)) observeService(primary, service.id);
        } catch { /* A failed observation cannot change the verdict. */ }
      }
      return { ...known, effect: 'allow' };
    }
    // A paired screen opens its areas and nothing else.
    // Someone signed in on a screen is judged as themselves.
    const paired = req.user?.sub ? null : await pairedScreen(copy);
    if (paired && !isSignInPath(copy.path) && !/^\/device\/station\//.test(copy.path)) {
      const door = await passes((res, next) => asScreen(copy, res, next));
      const known = { ...about, caller: 'screen', device: paired.id };
      const refuse = reason => ({ ...known, effect: 'refuse', reason, screenArea: sharedScreenArea(row.mountedOperation ?? row.operation) });
      if (door) return refuse(door >= 500 ? 'rules_unavailable' : 'not_open_to_this_screen');
      if (!rule) return { ...known, effect: 'allow' };
      if (rule.nativeContract || rule.deviceBinding === 'embedded' || rule.stationEffect || rule.stationActivity) return { ...known, effect: 'unchecked', reason: 'route_check' };
      return await passes((res, next) => rules.authorize(rule, copy, res, next, () => next(), true)) ? refuse('not_open_to_this_screen')
        : { ...known, effect: 'allow' };
    }
    if (finance) {
      if (!copy.authIdentity) return { ...about, effect: 'refuse', reason: 'sign_in_required' };
      const decision = await runtime.accessService.authorize({ ...copy.authIdentity, surface: 'browser' }, about.permission,
        { type: 'app', id: 'finance', householdId: primary });
      return decision.effect === 'allow' ? { ...about, effect: 'allow' } : { ...about, effect: 'refuse', reason: decision.reason };
    }
    const accountAccess = !rule && row.surfaceId === 'http.platform' && scopedAccountAccess(about.route);
    if (accountAccess) {
      const identity = copy.authIdentity;
      const caller = { ...about, needs: ['account'] };
      if (identity?.actor?.kind !== 'account') return { ...caller, effect: 'refuse', reason: 'sign_in_required' };
      const access = accountAccess(identity, copy.query?.scope);
      if (!access) return { ...caller, effect: 'unchecked' };
      const permission = access.authorization.action;
      const decision = await runtime.accessService.explain(access.authorization);
      if (decision.effect === 'allow' && !decision.conditional) return { ...caller, permission, effect: 'allow' };
      return { ...caller, permission, effect: 'refuse', reason: decision.effect === 'unavailable' ? 'rules_unavailable' : 'not_permitted' };
    }
    if (!rule) return row.surfaceId === 'unattributed-http' ? { ...about, effect: 'refuse', reason: 'no_rule_for_route' } : { ...about, effect: 'allow' };
    if (selected) return { ...about, ...await previewNativePermission({ runtime, req: copy, selected, adminDenied }) };
    // These carry a proof of their own, which only their handler can check.
    if (rule.nativeContract || rule.deviceBinding === 'embedded' || rule.deviceBinding === 'provider') return { ...about, effect: 'unchecked', reason: 'route_check' };
    // The handler checks the phone's own key or signature. It has answered, so what the
    // phone showed was right. An inbox request with no key, or with the token of a phone
    // that was never enrolled, is let in only until enforcement.
    if (rule.deviceBinding === 'notification' || (rule.deviceBinding === 'phone' && enrolledKey.test(req.get('Authorization') ?? ''))) {
      copy.verifyWorkload = async () => null;
    }
    const refused = await refusalFor(rule, copy);
    if (!refused && listsAssignmentTargets(about.route)) {
      const available = runtime.targetRoleExists?.(copy.query?.roleId);
      if (available == null) return { ...about, effect: 'unchecked' };
      if (!available) return { ...about, effect: 'refuse', reason: 'assignment_role_unavailable' };
    }
    if (!refused && about.route === 'POST /api/v1/gaming/sessions' && rule.action === 'gaming.write'
        && copy.authIdentity?.actor?.kind === 'account') {
      try {
        if (gamingSessionNeedsHost?.(copy.authIdentity.membership, copy.body) === true) {
          return { ...about, effect: 'refuse', reason: 'host_required' };
        }
      } catch { /* An unreadable game leaves the permission verdict alone. */ }
    }
    if (!refused) return { ...about, effect: 'allow' };
    const reason = refused >= 500 ? 'rules_unavailable'
      : !rule.policy.callerKinds.includes('account') ? 'needs_enrolled_device_or_service'
        : !copy.authIdentity ? rule.policy.callerKinds.includes('device') ? 'sign_in_or_enrolled_device_required' : 'sign_in_required'
          : 'not_permitted';
    // Enrolling the screen would open this one. No role needs to change for it.
    const screenArea = copy.authIdentity ? null : sharedScreenArea(row.mountedOperation ?? row.operation);
    return { ...about, effect: 'refuse', reason, screenArea };
  };
}

// The page that asked. A program has no page, so it gets the kind of program it is:
// a phone's media player and the speaker hub both send no device name with a stream.
const programs = [['program:android', /Dalvik\/|ExoPlayer|AndroidXMedia3|okhttp/i], ['program:player', /mpv|libmpv|Lavf|VLC/i],
  ['program:script', /^(?:curl|Wget|python|node|undici|axios)/i], ['browser', /^Mozilla\//]];
export const appOf = req => {
  try { return new URL(req.get('Referer')).pathname.split('/')[1] || 'home'; } catch {
    const agent = req.get('User-Agent') ?? '';
    return programs.find(([, pattern]) => pattern.test(agent))?.[0] ?? null;
  }
};

/** Reads service keys and can change none. */
function serviceReader({ configService, dataService, clock, householdId }) {
  const registry = new ServiceCredentialRegistry({
    repository: new YamlServiceCredentialStore({ dataService, householdIds: () => [householdId] }),
    secrets: new NodeServiceCredentialSecrets(), now: clock,
    runManagementAuthorized: () => { throw new Error('Warning mode changes no key'); },
  });
  const facts = serviceFacts({ configService });
  return req => readService({ backgroundService: backgroundServicePolicy, registry, householdId, facts }, req);
}

function judgeFailure(logger, route, error) {
  // Both storage errors have the same public message. Keep their distinction
  // without copying the storage context, which may identify a household.
  const code = ['store_unavailable', 'store_unreadable'].includes(error.code) ? error.code : undefined;
  logger?.error?.('iam.warning.judge_failed', { route, error: error.message, ...(code && { code }) });
}

const listedCalls = Object.values(BACKGROUND_SERVICES).flatMap(service => service.calls);
const serviceOperations = new Set(listedCalls.map(call => call.operation));
const conditionalCalls = new Set(listedCalls.filter(call => call.when).map(call => call.operation));

// Compare the service inputs before dispatch and after verification. Keep no
// additional copy of a credential or a payload while the handler is running.
function serviceEvidence(req, row) {
  try {
    const operation = row.mountedOperation ?? row.operation;
    if (!serviceOperations.has(operation)) return null;
    const key = bearer(req);
    const { householdId, method, originalUrl } = req;
    if (!key || !householdId || req.user || req.authIdentity || req.screen || !serviceHouseholdMatches(req, householdId)) return null;
    const body = conditionalCalls.has(operation) ? req.body : null;
    return createHash('sha256').update(JSON.stringify([operation, key, householdId, method, originalUrl, body])).digest('hex');
  } catch { return null; }
}

/** Watches the installed routes. Returns a function that takes the watch off again. */
export function watchRoutes({ routes, judge, warnings, logger, activity = null }) {
  const latest = new WeakMap();
  const restore = [];
  let complained = false;
  // After the answer has gone out, so judging can neither delay nor change it.
  async function judged(req, res) {
    const { layer, row, params, evidence } = latest.get(req);
    latest.delete(req);
    const route = row.mountedOperation ?? row.operation;
    // A failed request never contributes a live warning or service activity.
    // The disposable comparison can collect a separate verdict on a matched
    // authorization challenge. Earlier middleware refusals have no layer here.
    if (res.statusCode >= 400) {
      warnings.skipped?.(route, res.statusCode);
      if (![401, 403].includes(res.statusCode) || !warnings.sampleRefusal) return;
      try {
        const app = appOf(req);
        const sample = warnings.sampleRefusal(app);
        if (!sample) return;
        let outcome;
        try { outcome = await runWithRequestContext({}, () => judge({ layer, row, req, params })); }
        catch { outcome = { effect: 'failed' }; }
        if (outcome) await sample({ ...outcome, app });
      } catch { /* A missing sample cannot establish agreement. */ }
      return;
    }
    try {
      const observeService = evidence && res.writableFinished ? (home, id) => {
        if (serviceEvidence(req, row) === evidence) activity.record(home, id);
      } : undefined;
      const outcome = await runWithRequestContext({}, () => judge({ layer, row, req, params, observeService }));
      if (outcome) warnings.record({ ...outcome, app: appOf(req) });
    } catch (error) {
      if (!complained) judgeFailure(logger, route, error);
      complained = true;
      warnings.record({ effect: 'failed', route });
    }
  }
  for (const [layer, rows] of routes) {
    const original = layer.handle;
    const watched = function watchedDispatch(req, res, next) {
      const row = rows.find(candidate => (candidate.mountedOperation ?? candidate.operation).startsWith(req.method + ' '));
      if (row) {
        // Only the last route to take a request matters, and its values are gone once it answers.
        const first = !latest.has(req);
        const evidence = first && activity ? serviceEvidence(req, row) : latest.get(req)?.evidence;
        latest.set(req, { layer, row, params: { ...req.params }, evidence });
        if (first) res.once('close', () => void judged(req, res));
      }
      return original.call(this, req, res, next);
    };
    layer.handle = watched;
    restore.push(() => { if (layer.handle === watched) layer.handle = original; });
  }
  return () => restore.splice(0).forEach(undo => undo());
}

/**
 * Live updates, by the table in liveTopics.mjs. A connection is a paired screen, a
 * signed-in person, a background service, or nobody, and keeps what it was when it opened.
 */
export function socketJudge({ runtime, warnings, signedIn, stations = null, serviceFor = null, logger = null }) {
  let complained = false;
  const callers = new Map();
  const about = { permission: null, needs: ['account', 'device'], app: null, device: null };
  const screenOf = ({ id, grants }) => {
    const chosen = sharedScreenAreas(grants);
    return { id, areas: chosen.map(area => area.id), acts: chosen.filter(area => area.act).map(area => area.id) };
  };
  const safeName = name => /^[\w.*-]{1,64}$/.test(name) ? name : 'other';
  async function callerOf(headers) {
    const user = signedIn(headers);
    const identity = user && runtime.identityFor({ user });
    if (identity) return { kind: 'member', member: { roles: identity.membership.roles }, memberId: identity.membership.personId };
    const cookie = /(?:^|;)\s*__Host-dayside_station=([^;\s]+)/.exec(headers.cookie ?? '')?.[1];
    const station = cookie && stations?.registry ? await stations.registry.verifyStation(cookie, runtime.primary) : null;
    if (station?.kind === 'device') return { kind: 'screen', device: station.id,
      screen: screenOf(station) };
    const program = headers.authorization && serviceFor ? await serviceFor({ headers, path: '' }) : null;
    if (program) return { kind: 'service', device: program.id, service: BACKGROUND_SERVICES[program.id].live };
    return { kind: user ? 'member without an account' : 'nobody signed in', ...(user?.sub && { memberId: runtime.memberIdOf?.(user.sub) ?? null }) };
  }
  const nobody = Object.freeze({ kind: 'nobody signed in' });
  const note = (reason, row) => warnings.record(reason === null ? { effect: 'allow' } : reason === 'unchecked' ? { effect: 'unchecked', reason: 'connection_check' }
    : { ...about, effect: 'refuse', reason, ...row });
  return {
    async connected(id, { headers }) {
      // Kept as a promise, so a subscription sent at once waits for the answer.
      const caller = callerOf(headers).catch(error => {
        if (!complained) judgeFailure(logger, 'WS connect', error);
        complained = true;
        warnings.record({ effect: 'failed' });
        return nobody;
      });
      callers.set(id, caller);
      const { kind, device = null, member, memberId = null, screen, service } = await caller;
      warnings.record(member || screen || service ? { effect: 'allow' } : { ...about, effect: 'refuse', route: 'WS connect',
        reason: 'sign_in_or_enrolled_device_required', caller: kind, device, memberId });
    },
    async subscribed(id, names) {
      // Opened before warning mode started, so nobody looked at who it was.
      if (!callers.has(id)) return names.forEach(() => warnings.record({ effect: 'unchecked', reason: 'missed_start' }));
      const { kind, device = null, member, memberId = null, screen, service } = await callers.get(id);
      for (const name of names) {
        const reason = liveTopicRefusal(name, { member, screen, service });
        // Some topics carry an id after the colon. The family is enough to act on.
        note(reason, { caller: kind, device, memberId, roles: member?.roles ?? null, route: 'WS subscribe ' + safeName(String(name).split(':')[0]) });
      }
    },
    /** What a client sends. Only its name is kept, never what it says. */
    async sent(id, message) {
      if (!callers.has(id)) return warnings.record({ effect: 'unchecked', reason: 'missed_start' });
      const { kind, device = null, member, memberId = null, screen, service } = await callers.get(id);
      note(liveSendRefusal(message, { member, screen, service }), { caller: kind, device, memberId, roles: member?.roles ?? null,
        route: 'WS send ' + safeName(liveSend(message).name) });
    },
    closed: id => callers.delete(id),
  };
}

/**
 * Follows the saved switch, so warning mode starts and stops without a restart.
 * A judge that cannot be built is reported, and the house runs as before.
 */
export function createWarningMode({ configService, dataService, clock, logger, appRoutes, advise, eventBus, signedIn, stations = null, gamingSessionNeedsHost, releasePinned = false, liveEnforced = () => releasePinned, seed = null,
  activity = null, readMounts = null, setTimer = setInterval, clearTimer = clearInterval, checkEveryMs = 15_000, summaryEveryMs = 10 * minute }) {
  let active = null;
  let lastError = null;
  /** What to watch: `all`, `live` updates only, or nothing (null). */
  const wanted = () => {
    const { found, value } = dataService.system.readStrictEntry('auth/iam-rollout');
    if (!found || value?.warn !== true) return null;
    // With a pinned release and the switch on, refusals are real and logged as such.
    // Live connections may still be open then (liveSwitch.mjs).
    if (releasePinned && value.enabled === true) return liveEnforced() ? null : 'live';
    return 'all';
  };
  const operationIdOf = installedOperationIds;
  // What each warning says beside the request: its operation, the policy it was judged by and the live switch.
  const warningsFor = runtime => new AccessWarnings({ logger, clock, operationIdOf,
    policyRevision: () => runtime.policies.read(runtime.primary)?.revision ?? null, catalogVersion: runtime.catalogVersion,
    live: () => liveSetting(dataService.system.readStrictEntry('auth/iam-rollout').value) });
  function start(scope) {
    // Read the contracts' operation ids now, with the rest of the start, and not on the first refusal.
    operationIdOf('');
    const runtime = createJudgeRuntime({ configService, dataService, clock });
    const serviceFor = serviceReader({ configService, dataService, clock, householdId: runtime.primary });
    if (scope === 'live') {
      const warnings = warningsFor(runtime);
      const timer = setTimer(() => warnings.summarize(), summaryEveryMs);
      timer?.unref?.();
      active = { scope, warnings, sockets: socketJudge({ runtime, warnings, signedIn, stations, serviceFor, logger }), stop() { clearTimer(timer); warnings.summarize(); } };
      logger?.info?.('iam.warning.started', { routes: 0, live: true });
      return;
    }
    const survey = advise({ runtime, primary: runtime.primary, enforce: true });
    const { routes, rules } = survey;
    runtime.declarePermissions(() => readMounts?.(survey, runtime.catalog));
    // A policy to judge by that the owner can edit: saved once, and tried again while it cannot be (seedPolicy.mjs).
    let seedDue = seed !== null;
    const trySeed = () => { try { if (seedDue && seed(runtime) === true) seedDue = false; } catch { /* Still due. The judge starts without it. */ } };
    trySeed();
    const warnings = warningsFor(runtime);
    const judge = createJudge({ runtime, rules, appRoutes, stations, serviceFor, gamingSessionNeedsHost });
    const stop = watchRoutes({ routes, warnings, logger, activity, judge });
    const timer = setTimer(() => warnings.summarize(), summaryEveryMs);
    timer?.unref?.();
    active = { scope, warnings, trySeed, sockets: socketJudge({ runtime, warnings, signedIn, stations, serviceFor, logger }), stop() { stop(); clearTimer(timer); warnings.summarize(); } };
    logger?.info?.('iam.warning.started', { routes: routes.size, catalogVersion: runtime.catalogVersion(),
      policy: runtime.policies.read(runtime.primary).grants.length ? 'ready' : 'empty', members: runtime.directory.snapshot(runtime.primary)?.members.length ?? 0 });
  }
  function check() {
    try {
      const want = wanted();
      if (active && active.scope !== want) {
        active.stop();
        active = null;
        logger?.info?.('iam.warning.stopped', {});
      }
      if (want && !active) start(want);
      else active?.trySeed?.();
      lastError = null;
    } catch (error) {
      if (lastError !== error.message) logger?.error?.('iam.warning.unavailable', { error: error.message });
      lastError = error.message;
    }
  }
  // Watching a connection must never break it, or the server.
  const watching = work => work?.catch(error => judgeFailure(logger, 'WS', error));
  eventBus?.onClientConnection?.((id, _meta, req) => watching(active?.sockets.connected(id, req)));
  eventBus?.onClientSubscription?.((id, names) => watching(active?.sockets.subscribed(id, [].concat(names))));
  eventBus?.onClientMessage?.((id, message) => watching(active?.sockets.sent(id, message)));
  eventBus?.onClientDisconnection?.(id => active?.sockets.closed(id));
  const poll = setTimer(check, checkEveryMs);
  poll?.unref?.();
  check();
  // Entry can end a request before any route matches. Count only its final
  // status. On handoff the guard detaches and watchRoutes owns the answer.
  function watchBrowserEntry(res) {
    if (active?.scope !== 'all') return;
    const { warnings } = active;
    const finished = () => {
      if (active?.warnings === warnings && res.statusCode >= 400) warnings.skipped(null, res.statusCode);
    };
    res.once('finish', finished);
    return () => res.off('finish', finished);
  }
  return { check, watchBrowserEntry, list: () => active?.warnings.list() ?? null, active: () => active !== null,
    close() { clearTimer(poll); active?.stop(); active = null; } };
}
