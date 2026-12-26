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
import { createAccessFoundation, installedContracts } from './foundation.mjs';
import { nfcContracts } from './deviceDispatch.mjs';
import { matchingAction } from './contractCatalog.mjs';
import { publicPlatform } from './inheritedHttp.mjs';
import { expandContractManifest } from './contractManifest.mjs';
import { installedOperationIds } from './warningOperations.mjs';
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

function cached(clock, lifetimeMs, read) {
  const kept = new Map();
  return key => {
    const entry = kept.get(key);
    if (entry && clock() - entry.at < lifetimeMs) return entry.value;
    const value = read(key);
    kept.set(key, { at: clock(), value });
    return value;
  };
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
  return {
    ...foundation, directory, policies, accessService, primary,
    /** The store itself and the proposal, for seeding and for Admin's editors (seedPolicy.mjs). */
    savedPolicies: foundation.policies, proposedPolicy: proposed,
    /** Whether the household has saved a policy of its own, or is judged by the proposed one. */
    policySaved: householdId => foundation.policies.readForDecision(householdId).revision > 0,
    /**
     * Adds every declared permission, with the roles that hold it by default. A
     * full contract install is not possible here: it asks each route to prove that
     * its guard is in place, and in warning mode none is.
     */
    declarePermissions() {
      const permissions = loadContractManifests([...new Set(installedContracts.owners)])
        .flatMap(manifest => expandContractManifest(manifest).declaration?.permissions ?? []);
      for (const permission of permissions) {
        if (!catalog.action(permission.id)) catalog.registerAction(matchingAction(catalog, permission));
      }
      catalog.permissions = () => permissions;
    },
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

export function createJudge({ runtime, rules, appRoutes, serviceFor = async () => null, stations = null }) {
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

  async function refusalFor(rule, req) {
    // The administration area has a door of its own, in front of each permission.
    if (isAdminPath(req.path, appRoutes) && req.authIdentity) {
      const decision = await runtime.accessService.authorize({ ...req.authIdentity, surface: 'browser' }, 'admin.enter',
        { type: 'app', id: 'admin', householdId: primary });
      if (decision.effect !== 'allow') return 403;
    }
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
    // No contract will cover this route, so enforcement refuses it whoever asks.
    if (runtime.withoutContract?.(row.mountedOperation ?? row.operation)) return { ...about, effect: 'refuse', reason: 'no_rule_for_route' };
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
      if (rule.nativeContract || rule.deviceBinding === 'embedded' || rule.stationEffect || rule.stationActivity) return { ...known, effect: 'unchecked' };
      return await passes((res, next) => rules.authorize(rule, copy, res, next, () => next(), true)) ? refuse('not_open_to_this_screen')
        : { ...known, effect: 'allow' };
    }
    if (finance) {
      if (!copy.authIdentity) return { ...about, effect: 'refuse', reason: 'sign_in_required' };
      const decision = await runtime.accessService.authorize({ ...copy.authIdentity, surface: 'browser' }, about.permission,
        { type: 'app', id: 'finance', householdId: primary });
      return decision.effect === 'allow' ? { ...about, effect: 'allow' } : { ...about, effect: 'refuse', reason: decision.reason };
    }
    if (!rule) return row.surfaceId === 'unattributed-http' ? { ...about, effect: 'refuse', reason: 'no_rule_for_route' } : { ...about, effect: 'allow' };
    // These carry a proof of their own, which only their handler can check.
    if (rule.nativeContract || rule.deviceBinding === 'embedded' || rule.deviceBinding === 'provider') return { ...about, effect: 'unchecked' };
    // The handler checks the phone's own key or signature. It has answered, so what the
    // phone showed was right. An inbox request with no key, or with the token of a phone
    // that was never enrolled, is let in only until enforcement.
    if (rule.deviceBinding === 'notification' || (rule.deviceBinding === 'phone' && enrolledKey.test(req.get('Authorization') ?? ''))) {
      copy.verifyWorkload = async () => null;
    }
    const refused = await refusalFor(rule, copy);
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
    // Already refused today: enforcement changes nothing for this caller.
    if (res.statusCode >= 400) return void warnings.skipped?.();
    try {
      const observeService = evidence && res.writableFinished ? (home, id) => {
        if (serviceEvidence(req, row) === evidence) activity.record(home, id);
      } : undefined;
      const outcome = await runWithRequestContext({}, () => judge({ layer, row, req, params, observeService }));
      if (outcome) warnings.record({ ...outcome, app: appOf(req) });
    } catch (error) {
      if (!complained) judgeFailure(logger, row.operation, error);
      complained = true;
      warnings.record({ effect: 'failed' });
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
  const note = (reason, row) => warnings.record(reason === null ? { effect: 'allow' } : reason === 'unchecked' ? { effect: 'unchecked' }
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
      if (!callers.has(id)) return names.forEach(() => warnings.record({ effect: 'unchecked' }));
      const { kind, device = null, member, memberId = null, screen, service } = await callers.get(id);
      for (const name of names) {
        const reason = liveTopicRefusal(name, { member, screen, service });
        // Some topics carry an id after the colon. The family is enough to act on.
        note(reason, { caller: kind, device, memberId, roles: member?.roles ?? null, route: 'WS subscribe ' + safeName(String(name).split(':')[0]) });
      }
    },
    /** What a client sends. Only its name is kept, never what it says. */
    async sent(id, message) {
      if (!callers.has(id)) return warnings.record({ effect: 'unchecked' });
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
export function createWarningMode({ configService, dataService, clock, logger, appRoutes, advise, eventBus, signedIn, stations = null, releasePinned = false, liveEnforced = () => releasePinned, seed = null,
  activity = null, setTimer = setInterval, clearTimer = clearInterval, checkEveryMs = 15_000, summaryEveryMs = 10 * minute }) {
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
    policyRevision: () => runtime.policies.read(runtime.primary)?.revision ?? null,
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
    const { routes, rules } = advise({ runtime, primary: runtime.primary, enforce: true });
    runtime.declarePermissions();
    // A policy to judge by that the owner can edit: saved once, and tried again while it cannot be (seedPolicy.mjs).
    let seedDue = seed !== null;
    const trySeed = () => { try { if (seedDue && seed(runtime) === true) seedDue = false; } catch { /* Still due. The judge starts without it. */ } };
    trySeed();
    const warnings = warningsFor(runtime);
    const stop = watchRoutes({ routes, warnings, logger, activity, judge: createJudge({ runtime, rules, appRoutes, stations, serviceFor }) });
    const timer = setTimer(() => warnings.summarize(), summaryEveryMs);
    timer?.unref?.();
    active = { scope, warnings, trySeed, sockets: socketJudge({ runtime, warnings, signedIn, stations, serviceFor, logger }), stop() { stop(); clearTimer(timer); warnings.summarize(); } };
    logger?.info?.('iam.warning.started', { routes: routes.size,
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
  return { check, list: () => active?.warnings.list() ?? null, active: () => active !== null,
    close() { clearTimer(poll); active?.stop(); active = null; } };
}
