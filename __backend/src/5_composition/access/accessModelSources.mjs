import { createAccessModel, rolePermissions } from '../../../../__capabilities/iam/server/public.mjs';
import { loadContractManifests } from '#system/config/apiContractLoader.mjs';
import { isAdminPath } from '#api/middleware/sensitiveBrowserAccess.mjs';
import { BACKGROUND_SERVICES } from '#apps/auth/backgroundService.mjs';
import { API_LIST_LIMIT, httpApi, registeredHttpPattern } from '#apps/auth/AccessWarnings.mjs';
import { pairableScreens, sharedScreenAreas, sharedScreenOpens } from '#apps/auth/sharedScreen.mjs';
import { createJudgeRuntime, installedWarningBindings } from './accessWarningMode.mjs';
import { matchingAction } from './contractCatalog.mjs';
import { expandContractManifest } from './contractManifest.mjs';
import { installedContracts } from './foundation.mjs';
import { assemblyInventory, operationKey } from './operationInventory.mjs';

/**
 * What the access model is read from: the contracts, the household's policy and
 * member list, the screens' pairings and the services' call lists.
 *
 * It reads the same rules warning mode judges by, in every mode: the saved
 * policy and member list when there are any, otherwise the ones a migration
 * would propose. It installs nothing and writes nothing.
 * __docs/reference/iam/access-model.md
 */
export const adminPrerequisites = (appRoutes = {}) => row => row.channel === 'http'
  && isAdminPath(row.operation.split(' ')[1]?.replace(/^\/api\/v1(?=\/|$)/, '') ?? '', appRoutes)
  ? ['admin.enter'] : [];

const SERVICE_LIST_SOURCE = '__backend/src/3_applications/auth/backgroundService.mjs';

/**
 * Each owner's contract, read on its own. One that cannot be read, or that the
 * schema refuses, is kept as `invalid` with whatever operations it lists, so a
 * mistake in one file hides nothing else and stops nothing.
 */
export function readContractManifests(owners = [...new Set(installedContracts.owners)], load = loadContractManifests) {
  return owners.map(owner => {
    let manifest;
    try { [manifest] = load([owner]); } catch (error) { return { owner, invalid: true, errors: [error.message] }; }
    const { declaration, errors } = expandContractManifest(manifest);
    if (declaration) return { owner, permissions: declaration.permissions, operations: declaration.operations };
    return { owner, invalid: true, errors, operations: Array.isArray(manifest?.operations) ? manifest.operations : undefined };
  });
}

/**
 * What happens to a live connection as the server runs: `enforced` when the access
 * rules decide it, `judged` when warnings only report on it, otherwise `open`.
 * The switch itself is the mode's `live`.
 */
export const liveState = ({ record, liveEnforced = false }) => (
  liveEnforced ? 'enforced' : record?.warn === true ? 'judged' : 'open');

// Keep the route counts used by Warnings, but retain the inventory identities
// behind each route so Actions can distinguish selectors on the same mount.
function selectorOf(row, declared) {
  const entry = declared.get(operationKey(row));
  const id = entry?.operationId && entry.operationId + (entry.variant ? '~' + entry.variant : '');
  return { surfaceId: row.surfaceId ?? null, variant: row.variant, owner: row.owner,
    id: row.ambiguous || row.unboundTerminal ? null : registeredHttpPattern(row.operation, id)?.id ?? null };
}

function routeReports(observed, declared, fallback) {
  return [...(fallback ?? observed).keys()].sort().slice(0, API_LIST_LIMIT).map(operation => {
    const api = httpApi(operation, fallback?.get(operation));
    const matches = observed.get(operation);
    if (!api || !matches?.length) return api;
    const selectors = matches.slice(0, API_LIST_LIMIT).map(row => selectorOf(row, declared));
    return { ...api, id: matches.length === 1 ? selectors[0].id : null, selectorCount: matches.length, selectors };
  }).filter(Boolean);
}

function surveyDetails(survey, manifests, surfaces, contracts, declared, withoutRule) {
  const missing = new Map();
  const unruled = new Map();
  const discrepancies = [];
  const withheld = new Map();
  const result = undeclaredReason => ({
    discrepancies,
    withoutRuleRoutes: routeReports(unruled, declared, withoutRule),
    ...(undeclaredReason ? { undeclared: null, undeclaredRoutes: null, undeclaredReason }
      : { undeclared: missing.size, undeclaredRoutes: routeReports(missing, declared) }),
  });
  if (!survey.mounted?.length) return result('incomplete_route_survey');
  const contractsAvailable = manifests && !manifests.some(row => row.invalid);
  const { rows, issues } = assemblyInventory({ mounted: survey.mounted, registrations: { surfaces, contracts } });
  const add = (map, row) => {
    if (!map.has(row.operation)) map.set(row.operation, []);
    map.get(row.operation).push(row);
  };
  for (const row of rows) {
    if (row.channel !== 'http' || !row.observed) continue;
    const causes = [];
    if (contractsAvailable && !declared.has(operationKey(row))) {
      add(missing, row);
      causes.push('undeclared');
    }
    if (row.surfaceId === 'unattributed-http' && withoutRule.has(row.operation)) {
      add(unruled, row);
      causes.push('withoutRule');
    }
    if (row.unboundTerminal) causes.push('unboundTerminal');
    if (row.ambiguous) causes.push('ambiguous');
    if (!causes.length) continue;
    // Never expose a query, fragment or malformed label. A survey-local
    // position keeps selectors together without inventing a declaration ID.
    const operation = registeredHttpPattern(row.operation) ? row.operation : null;
    if (!operation && !withheld.has(row.operation)) withheld.set(row.operation, withheld.size + 1);
    discrepancies.push({ channel: row.channel, operation, ...selectorOf(row, declared), causes,
      ...(!operation && { unresolvedRoute: withheld.get(row.operation) }) });
  }
  if (!contractsAvailable) return result('contracts_unavailable');
  return result(survey.opaque?.length !== 0 || issues.some(issue => issue.code === 'opaque') ? 'incomplete_route_survey' : null);
}

/** The routes warning mode marks unchecked, and those with no rule or declaration. */
export function uncheckedRoutes(survey, nativeWarningFor, manifests = null, surfaces = []) {
  if (!survey) return { routes: null, withoutRule: null, operations: [], reason: 'routes_not_surveyed' };
  const contracts = [];
  const declared = new Map();
  for (const manifest of manifests ?? []) {
    if (manifest.invalid) continue;
    for (const row of manifest.operations ?? []) {
      if (row.channel !== 'http') continue;
      contracts.push(row);
      const identity = operationKey(row);
      declared.set(identity, declared.has(identity) ? null : row);
    }
  }
  const operations = [];
  const withoutRule = new Map();
  for (const [layer, rows] of survey.routes) {
    for (const row of rows) {
      const operation = row.mountedOperation ?? row.operation;
      const rule = survey.rules.ruleFor(layer, operation.split(' ', 1)[0]);
      if (!rule) {
        if (row.surfaceId !== 'unattributed-http') continue;
        const entry = declared.get(operationKey({ ...row, operation }));
        const id = entry?.operationId && entry.operationId + (entry.variant ? '~' + entry.variant : '');
        if (!withoutRule.has(operation) || id) withoutRule.set(operation, id);
      } else if ((rule.nativeContract && !nativeWarningFor?.(rule, operation)?.allCallers)
          || ['embedded', 'provider'].includes(rule.deviceBinding)) operations.push(operation);
    }
  }
  const unique = [...new Set(operations)].sort();
  return {
    routes: unique.length, operations: unique, withoutRule: withoutRule.size,
    ...surveyDetails(survey, manifests, surfaces, contracts, declared, withoutRule),
  };
}

/**
 * The Admin parent's own administrator check, asked again for each request.
 * With scoped sign-in it is the `admin.enter` decision; without, the stored
 * account's roles and live session, and always a signed-in person. Either way
 * only for this installation's household.
 */
export function accessModelAuthority({ scopedAuth = null, checkAuthority, householdId }) {
  const refuse = (status, code) => ({ allowed: false, status, code });
  return async req => {
    if (!scopedAuth?.routes.enabledFor(req)) {
      // The house network alone may open the rest of Admin. It does not read who holds what.
      if (!req.user) return refuse(401, 'login_required');
      const verdict = await checkAuthority(req);
      return verdict?.allowed === true && req.householdId !== householdId ? refuse(403, 'forbidden') : verdict;
    }
    const identity = req.authIdentity;
    if (!identity?.session || identity.actor?.kind !== 'account') return refuse(401, 'unauthenticated');
    if (identity.householdId !== req.householdId || req.householdId !== householdId) return refuse(403, 'forbidden');
    const decision = await scopedAuth.accessService.authorize({ ...identity, surface: 'browser' }, 'admin.enter',
      { type: 'app', id: 'admin', householdId });
    if (!scopedAuth.routes.isCurrent(identity) || !scopedAuth.sessionStore.resolve({
      householdId, accountId: identity.actor.id, sid: identity.session.id,
    })) return refuse(401, 'unauthenticated');
    return decision.effect === 'allow' ? { allowed: true } : refuse(403, 'forbidden');
  };
}

/** Recording and Access require a signed-in person. Starter Library keeps its legacy check until scoped sign-in. */
export function adminRouteAuthorities({ scopedAuth = null, checkAuthority, householdId }) {
  const signedInAdmin = accessModelAuthority({ scopedAuth, checkAuthority, householdId });
  return {
    signedInAdmin,
    starterLibrary: req => scopedAuth?.routes.enabledFor(req) ? signedInAdmin(req) : checkAuthority(req),
  };
}

/**
 * The rules warning mode judges by, built again for a reader of its own: the
 * judge's runtime with the route survey and every declared permission, and the
 * contracts as they were read. `surveyed` is false until the server has
 * assembled its routes.
 */
export function readAccessRules({ configService, dataService, clock = Date.now, advise = null, logger = null }) {
  const complain = (event, error) => logger?.error?.(event, { error: error.message });
  const runtime = createJudgeRuntime({ configService, dataService, clock });
  let survey = null;
  try { survey = advise ? advise({ runtime, primary: runtime.primary, enforce: true }) : null; }
  catch (error) { complain('access.model.survey_failed', error); }
  const manifests = readContractManifests();
  const invalid = manifests.filter(row => row.invalid);
  if (invalid.length) logger?.warn?.('access.model.contracts_invalid', { owners: invalid.map(row => row.owner) });
  // As warning mode declares them: each permission, with the roles that hold it by default.
  const declared = manifests.filter(row => !row.invalid).flatMap(row => row.permissions);
  for (const permission of declared) {
    try {
      const action = runtime.catalog.action(permission.id) ? null : matchingAction(runtime.catalog, permission);
      if (action) runtime.catalog.registerAction(action);
    } catch { /* A permission the catalog refuses is shown as declared and held by nobody. */ }
  }
  runtime.catalog.permissions = () => declared;
  const known = new Map(rolePermissions(runtime.catalog).map(row => [row.id, row]));
  const described = manifests.map(row => row.invalid ? row : { ...row, permissions: row.permissions.map(permission => {
    const action = runtime.catalog.action(permission.id);
    const { callerKinds, surfaces, proof, relationship } = action ?? {};
    return { ...permission, ...(action ? { callerKinds, surfaces, proof, relationship } : {}), authority: known.get(permission.id)?.authority ?? null };
  }) });
  const { nativeWarningFor } = installedWarningBindings(manifests, { configService, dataService, clock });
  return { runtime, manifests: described, unchecked: uncheckedRoutes(survey, nativeWarningFor, manifests, runtime.catalog.surfaces()), surveyed: survey !== null };
}

/**
 * The roles on each member's profile ("Assigned Roles"), which today's checks
 * read. They are shown beside the roles of the access policy and never mixed
 * into them: enforcement gives a person nothing for a profile role.
 */
export function profileRolesOf(runtime, roster) {
  const roles = {};
  for (const member of roster?.members ?? []) {
    try {
      const listed = runtime.accounts.readLegacyIdentity(member.storageKey ?? member.personId).profile?.roles;
      roles[member.personId] = Array.isArray(listed) ? [...new Set(listed.filter(role => typeof role === 'string' && role))].sort() : [];
    } catch { roles[member.personId] = null; }
  }
  return roles;
}

// One slot per listed service for this installation, shared by Warn and enforcement.
export function createAccessActivity({ householdId, clock }) {
  const calls = new Map();
  return {
    record(home, id) {
      if (home !== householdId || !Object.hasOwn(BACKGROUND_SERVICES, id)) return;
      const at = clock();
      if (Number.isSafeInteger(at) && at >= 0) calls.set(id, at);
    },
    lastCalledAt: (home, id) => home === householdId ? calls.get(id) ?? null : null,
  };
}

// The build supplies its full revision independently of the private CI report.
export function readContractCoverage(dataService, revision = process.env.DAYSIDE_SOURCE_SHA) {
  if (!/^[a-f0-9]{40}$/.test(revision)) return null;
  const { found, value } = dataService.system.readStrictEntry('auth/contract-coverage');
  return found && value?.revision === revision ? value : null;
}

export function createAccessModelSources({
  configService, dataService, clock = Date.now, stations = null, readMode = () => ({ mode: 'off', live: 'on' }), liveEnforced = () => false,
  appRoutes = {}, logger = null, keepMs = 5000, activity = null,
}) {
  let advise = null;
  let fixed = null;
  let kept = null;
  // Counts what was forgotten: a model whose reading began before that is not kept.
  let turn = 0;
  const complain = (event, error) => logger?.error?.(event, { error: error.message });

  // The contracts and the routes do not change while the server runs. Without the
  // route survey the result is not kept, so the next request tries again.
  function fixedParts() {
    if (fixed) return fixed;
    const parts = readAccessRules({ configService, dataService, clock, advise, logger });
    if (parts.surveyed) fixed = parts;
    return parts;
  }

  const services = Object.values(BACKGROUND_SERVICES).map(({ id, name, calls, live }) => ({
    id, name, live, source: SERVICE_LIST_SOURCE,
    calls: calls.map(call => ({ entry: `${call.method} ${call.path}`, operation: call.operation, conditional: Boolean(call.when) })),
  }));

  async function pairedScreens(householdId, reasons) {
    if (!stations?.registry) {
      reasons.screens = 'pairing_unavailable';
      return null;
    }
    try {
      const known = pairableScreens((configService.getDevicePages ?? configService.getHouseholdDevices).call(configService, householdId));
      const found = await stations.registry.stations({ householdId, ids: known.map(row => row.id) });
      return { paired: found.map((row, index) => {
        const grants = row.credentialId ? row.grants ?? [] : null;
        const at = row.signedIn?.at;
        return { id: row.id, label: known[index].name, paired: grants !== null,
          lastSeenAt: grants && Number.isSafeInteger(at) && at >= 0 ? at : null,
          areas: grants ? sharedScreenAreas(grants) : [], opens: grants ? sharedScreenOpens(grants) : [] };
      }) };
    } catch (error) {
      complain('access.model.pairings_unreadable', error);
      reasons.screens = 'pairing_records_unreadable';
      return null;
    }
  }

  function rollout() {
    try {
      const { found, value } = dataService.system.readStrictEntry('auth/iam-rollout');
      return found ? value : null;
    } catch { return null; }
  }

  async function read() {
    const { runtime, manifests, unchecked } = fixedParts();
    const { primary } = runtime;
    const reasons = {};
    const attempt = (name, reason, work) => {
      try { return work(); } catch (error) {
        complain('access.model.' + name + '_unreadable', error);
        reasons[reason] = name + '_unreadable';
        return null;
      }
    };
    const policy = attempt('policy', 'roles', () => runtime.policies.read(primary));
    const roster = attempt('member_list', 'people', () => runtime.directory.snapshot(primary));
    const installationPolicy = attempt('installation_policy', 'installation', () => runtime.policies.read(null));
    return {
      manifests, policy, roster, unchecked, reasons,
      contractCoverage: attempt('contract_coverage', 'contractCoverage', () => readContractCoverage(dataService)),
      services: services.map(row => ({ ...row, lastCalledAt: activity?.lastCalledAt(primary, row.id) ?? null })),
      profileRoles: roster ? attempt('profile', 'profileRoles', () => profileRolesOf(runtime, roster)) : null,
      screens: await pairedScreens(primary, reasons),
      policySaved: Boolean(policy) && attempt('policy', 'roles', () => runtime.policySaved(primary)) === true,
      rosterSaved: Boolean(roster) && attempt('member_list', 'people', () => runtime.memberships.read(primary) !== null) === true,
      installation: installationPolicy && { policy: installationPolicy,
        rolesOf: member => member.accountId ? runtime.accessService.installationAuthority.rolesFor(member.accountId) : [] },
      // The administration area has a door of its own, in front of each permission.
      alsoNeeds: adminPrerequisites(appRoutes),
      // The mode and the live switch exactly as the mode route reports them.
      ...(({ mode, live }) => ({ mode, live }))(readMode()),
      liveState: liveState({ record: rollout(), liveEnforced: liveEnforced() === true }),
    };
  }

  function forget() {
    turn += 1;
    kept = null;
    fixed?.runtime.forgetKept();
  }

  return {
    /** The route survey, once the server has assembled its routes. */
    setAdvise(survey) { advise = survey; },
    /** After a save: the next question is answered from the files. Only what is shown, never what decides. */
    forget,
    /** The household this installation's model describes. */
    householdId: () => configService.getDefaultHouseholdId(),
    /** The model as it stands. Kept for a few seconds: one page asks several questions. */
    async model({ fresh = false } = {}) {
      // Scoped warnings must reflect a membership edit on the very next read.
      if (fresh) forget();
      if (kept && clock() - kept.at < keepMs) return kept.model;
      const mine = turn;
      const model = createAccessModel(await read());
      if (mine === turn) kept = { at: clock(), model };
      return model;
    },
  };
}
