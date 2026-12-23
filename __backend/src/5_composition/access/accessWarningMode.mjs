import { MembershipDirectory } from '#apps/auth/MembershipDirectory.mjs';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { AccessTelemetry } from '#apps/auth/AccessTelemetry.mjs';
import { AccessWarnings } from '#apps/auth/AccessWarnings.mjs';
import { Grant } from '#domains/access/value-objects/Grant.mjs';
import { resolveScope } from '#domains/access/services/HouseholdResolution.mjs';
import { loadContractManifests } from '#system/config/apiContractLoader.mjs';
import { runWithRequestContext } from '#system/runtime/requestContext.mjs';
import { personalAccess } from '#api/middleware/personalAccess.mjs';
import { roomAccess, roomOperation } from '#api/middleware/screenIdentityResolver.mjs';
import { isAdminPath } from '#api/middleware/sensitiveBrowserAccess.mjs';
import { readService } from '#api/middleware/serviceAccess.mjs';
import { ServiceCredentialRegistry } from '#apps/auth/ServiceCredentialRegistry.mjs';
import { NodeServiceCredentialSecrets, YamlServiceCredentialStore } from '#adapters/auth/YamlServiceCredentialStore.mjs';
import { serviceFacts } from './workloads.mjs';
import { sharedScreenArea } from '#apps/auth/sharedScreen.mjs';
import { starterPolicy } from '#apps/auth/starterPolicy.mjs';
import { createAccessFoundation, installedContracts } from './foundation.mjs';
import { matchingAction } from './contractCatalog.mjs';
import { expandContractManifest } from './contractManifest.mjs';
import { mqttDeliveryTopics } from './householdMqttInputs.mjs';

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
export function createJudgeRuntime({ configService, dataService, clock }) {
  const primary = configService.getDefaultHouseholdId();
  const foundation = createAccessFoundation({ configService, dataService, clock, logger: null,
    contractRegistry: installedContracts, deferContractInstall: true });
  const { catalog } = foundation;
  const memberships = { read: cached(clock, minute, id => foundation.memberships.read(id) ?? foundation.importer.proposedRoster(id)) };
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
    eligibilityConflicts: () => false,
    // Whose records they are, and no way to open them.
    personData: { personalStore: ({ ownerId, personId }) => {
      const { storageKey } = directory.member(ownerId, personId);
      return { storageKey };
    } },
    sessionStore: { resolve: () => session },
    resolveScope: input => resolveScope(input, personId => directory.member(input.origin, personId)?.householdId),
    routes: { enabledFor: () => true, boundFor: () => true, isCurrent: () => true, now: clock },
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
  const { stationOrigin, registry } = stations ?? {};
  const asScreen = stationOrigin && roomAccess({ registry, stationOrigin, scopedAuth: runtime, installationHousehold: primary, appRoutes });
  const stationHost = stationOrigin && new URL(stationOrigin).host;
  const sessionOf = req => /(?:^|;)\s*__Host-dayside_station=([^;\s]+)/.exec(req.get('Cookie') ?? '')?.[1] ?? null;
  const fromScreen = req => stationHost && (req.get('Host')?.toLowerCase() === stationHost || sessionOf(req) !== null);
  const personal = personalAccess({ scopedAuth: runtime, sessionCurrent: () => true, appRoutes });

  // A copy the checks may write on. Its own headers and address, everything else read through.
  function copyOf(req, params) {
    const identity = runtime.identityFor(req);
    const own = value => ({ value, writable: true, configurable: true, enumerable: true });
    return Object.create(req, {
      url: own(req.originalUrl.replace(/^\/api\/v1(?=\/|$)/, '') || '/'), headers: own({ ...req.headers }), params: own(params),
      authIdentity: own(identity ?? undefined), householdId: own(req.householdId ?? primary),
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
          { type: 'app', id: room.domain, householdId: primary });
        if (decision.effect !== 'allow') return 403;
        req.roomAdmission = room.action;
      }
    }
    return passes((res, next) => rules.authorize(rule, req, res, next, () => next(), true));
  }

  return async function judge({ layer, row, req, params }) {
    const rule = rules.ruleFor(layer, req.method);
    const copy = copyOf(req, params);
    const about = {
      route: row.mountedOperation ?? row.operation, permission: rule?.action ?? null, needs: rule?.policy.callerKinds ?? null,
      caller: copy.authIdentity ? 'member' : req.user?.sub ? 'member without an account' : req.get('X-Dayside-Device') ? 'device' : 'nobody signed in',
      roles: copy.authIdentity?.membership.roles ?? null, device: req.get('X-Dayside-Device'),
    };
    if (row.unavailable) return null;
    // A key issued ahead of time is judged by the same list that enforcement uses.
    const service = await serviceFor(copy);
    if (service) {
      const operation = row.mountedOperation ?? row.operation;
      const known = { ...about, caller: 'service', device: service.id };
      return service.calls.some(call => call.operation === operation) ? { ...known, effect: 'allow' }
        : { ...known, effect: 'refuse', reason: 'not_on_the_service_list' };
    }
    // The screens' own address answers only a paired screen, and only for its areas.
    if (fromScreen(copy) && !/^\/device\/station\//.test(copy.path)) {
      const door = await passes((res, next) => asScreen(copy, res, next));
      // A refused screen is not named on the request, and its name is what the reader needs.
      const paired = await registry.verifyStation(sessionOf(copy), primary);
      const known = { ...about, caller: 'screen', device: paired?.id ?? about.device };
      const refuse = reason => ({ ...known, effect: 'refuse', reason, screenArea: sharedScreenArea(row.mountedOperation ?? row.operation) });
      if (door) return refuse(door >= 500 ? 'rules_unavailable' : door === 401 ? 'screen_not_paired' : 'not_open_to_this_screen');
      if (!rule) return { ...known, effect: 'allow' };
      if (rule.nativeContract || rule.deviceBinding === 'embedded' || rule.stationEffect || rule.stationActivity) return { ...known, effect: 'unchecked' };
      return await passes((res, next) => rules.authorize(rule, copy, res, next, () => next(), true)) ? refuse('not_open_to_this_screen')
        : { ...known, effect: 'allow' };
    }
    if (!rule && row.surfaceId === 'finance-household') {
      const entry = runtime.catalog.surface(row);
      Object.assign(about, { permission: entry.action, needs: ['account'] });
      if (!copy.authIdentity) return { ...about, effect: 'refuse', reason: 'sign_in_required' };
      const decision = await runtime.accessService.authorize({ ...copy.authIdentity, surface: 'browser' }, entry.action,
        { type: 'app', id: 'finance', householdId: primary });
      return decision.effect === 'allow' ? { ...about, effect: 'allow' } : { ...about, effect: 'refuse', reason: decision.reason };
    }
    if (!rule) return row.surfaceId === 'unattributed-http' ? { ...about, effect: 'refuse', reason: 'no_rule_for_route' } : { ...about, effect: 'allow' };
    // These carry a proof of their own, which only their handler can check.
    if (rule.nativeContract || rule.deviceBinding === 'embedded') return { ...about, effect: 'unchecked' };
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

const appOf = req => {
  try { return new URL(req.get('Referer')).pathname.split('/')[1] || 'home'; } catch { return null; }
};

/** Reads service keys and can change none. */
function serviceReader({ configService, dataService, clock, householdId }) {
  const registry = new ServiceCredentialRegistry({
    repository: new YamlServiceCredentialStore({ dataService, householdIds: () => [householdId] }),
    secrets: new NodeServiceCredentialSecrets(), now: clock,
    runManagementAuthorized: () => { throw new Error('Warning mode changes no key'); },
  });
  const facts = serviceFacts({ configService });
  return req => readService({ registry, householdId, facts }, req);
}

/** Watches the installed routes. Returns a function that takes the watch off again. */
export function watchRoutes({ routes, judge, warnings, logger }) {
  const latest = new WeakMap();
  const restore = [];
  let complained = false;
  // After the answer has gone out, so judging can neither delay nor change it.
  async function judged(req, res) {
    // Already refused today: enforcement changes nothing for this caller.
    if (res.statusCode >= 400) return;
    const { layer, row, params } = latest.get(req);
    try {
      const outcome = await runWithRequestContext({}, () => judge({ layer, row, req, params }));
      if (outcome) warnings.record({ ...outcome, app: appOf(req) });
    } catch (error) {
      if (!complained) logger?.error?.('iam.warning.judge_failed', { route: row.operation, error: error.message });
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
        latest.set(req, { layer, row, params: { ...req.params } });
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
 * Live updates. Enforcement opens a socket only for a signed-in adult, and
 * passes on only the topics that have a reviewed permission.
 */
export function socketJudge({ runtime, warnings, signedIn }) {
  const topics = new Set([...Object.keys(mqttDeliveryTopics), 'media:queue']);
  const about = { permission: null, needs: ['account'], app: null, device: null };
  return {
    connected({ headers }) {
      const user = signedIn(headers);
      const identity = user && runtime.identityFor({ user });
      warnings.record(identity ? { effect: 'allow' } : { ...about, effect: 'refuse', route: 'WS connect', reason: 'sign_in_required',
        caller: user ? 'member without an account' : 'nobody signed in' });
    },
    subscribed(names) {
      for (const name of names) {
        // Some topics carry an id after the colon. The family is enough to act on.
        const family = topics.has(name) ? name : String(name).split(':')[0];
        warnings.record(topics.has(name) ? { effect: 'allow' } : { ...about, effect: 'refuse', reason: 'no_permission_for_topic',
          route: 'WS subscribe ' + (/^[\w.*-]{1,64}$/.test(family) ? family : 'other'), caller: 'any' });
      }
    },
  };
}

/**
 * Follows the saved switch, so warning mode starts and stops without a restart.
 * A judge that cannot be built is reported, and the house runs as before.
 */
export function createWarningMode({ configService, dataService, clock, logger, appRoutes, advise, eventBus, signedIn, stations = null, releasePinned = false,
  setTimer = setInterval, clearTimer = clearInterval, checkEveryMs = 15_000, summaryEveryMs = 10 * minute }) {
  let active = null;
  let lastError = null;
  const wanted = () => {
    const { found, value } = dataService.system.readStrictEntry('auth/iam-rollout');
    // With a pinned release and the switch on, refusals are real and logged as such.
    return found && value?.warn === true && !(releasePinned && value.enabled === true);
  };
  function start() {
    const runtime = createJudgeRuntime({ configService, dataService, clock });
    const { routes, rules } = advise({ runtime, primary: runtime.primary, enforce: true });
    runtime.declarePermissions();
    const warnings = new AccessWarnings({ logger, clock });
    const stop = watchRoutes({ routes, warnings, logger, judge: createJudge({ runtime, rules, appRoutes, stations,
      serviceFor: serviceReader({ configService, dataService, clock, householdId: runtime.primary }) }) });
    const timer = setTimer(() => warnings.summarize(), summaryEveryMs);
    timer?.unref?.();
    active = { warnings, sockets: socketJudge({ runtime, warnings, signedIn }), stop() { stop(); clearTimer(timer); warnings.summarize(); } };
    logger?.info?.('iam.warning.started', { routes: routes.size,
      policy: runtime.policies.read(runtime.primary).grants.length ? 'ready' : 'empty', members: runtime.directory.snapshot(runtime.primary)?.members.length ?? 0 });
  }
  function check() {
    try {
      const want = wanted();
      if (want && !active) start();
      else if (!want && active) {
        active.stop();
        active = null;
        logger?.info?.('iam.warning.stopped', {});
      }
      lastError = null;
    } catch (error) {
      if (lastError !== error.message) logger?.error?.('iam.warning.unavailable', { error: error.message });
      lastError = error.message;
    }
  }
  // The bus reports a failing listener itself, and carries on.
  eventBus?.onClientConnection?.((_id, _meta, req) => active?.sockets.connected(req));
  eventBus?.onClientSubscription?.((_id, names) => active?.sockets.subscribed([].concat(names)));
  const poll = setTimer(check, checkEveryMs);
  poll?.unref?.();
  check();
  return { check, list: () => active?.warnings.list() ?? null, active: () => active !== null,
    close() { clearTimer(poll); active?.stop(); active = null; } };
}
