import { AccessService } from '#apps/auth/AccessService.mjs';
import { AccessTelemetry } from '#apps/auth/AccessTelemetry.mjs';
import { mountAdministration } from '../../../../__capabilities/iam/server/public.mjs';
import { readAccessRules } from './accessModelSources.mjs';
import { installedContracts } from './foundation.mjs';
import { createPolicyAdministration } from './policyAdministration.mjs';

/**
 * The household policy routes where there is no scoped sign-in: the modes `off`
 * and `warn`. They read and change the one saved policy warning mode judges by,
 * through the same store, editors and history as an enforcing installation.
 *
 *   off   the policy is shown and nothing can be changed (409 read_only_in_off)
 *   warn  an administrator edits it: preview, then publish
 *
 * Who may use them is today's Admin check, asked again for every request: a
 * signed-in person whose stored account still opens Admin, with a live session.
 * The person must also be an adult administrator or owner on the member list.
 * Today's sign-in is the only proof there is here, so it stands for the recent
 * proof a change of grants asks for under enforcement.
 * __docs/reference/iam/administration.md
 */
const key = ({ surfaceId, channel, operation, variant = '' }) => JSON.stringify([surfaceId, channel, operation, variant]);
const PROOF_KEPT_MS = 4 * 60_000;

/**
 * The declared contracts, in the shape the editors read from an installed catalog:
 * each permission with the operations that need it. Nothing is installed.
 */
export function declaredCatalog(catalog, manifests) {
  const operations = new Map();
  const needing = new Map();
  const declared = new Map();
  for (const manifest of manifests.filter(row => !row.invalid)) {
    for (const permission of manifest.permissions) if (!declared.has(permission.id)) declared.set(permission.id, permission);
  }
  for (const manifest of manifests.filter(row => !row.invalid)) {
    for (const row of manifest.operations) {
      const permission = declared.get(row.action);
      if (!permission || operations.has(key(row))) continue;
      const { surfaceId, channel, operation, variant = '' } = row;
      operations.set(key(row), { ...row, owner: manifest.owner, resolver: permission.resolver, resourceType: permission.resourceType, scope: permission.scope });
      needing.set(row.action, [...needing.get(row.action) ?? [], { surfaceId, channel, operation, variant }]);
    }
  }
  const permissions = [...declared.values()].map(({ id, resourceType, scope, defaultRoles, sensitive, effects, serviceId }) => ({
    id, resourceType, scope, defaultRoles, sensitive, effects, serviceId, operations: needing.get(id) ?? [],
    authority: catalog.action(id)?.authority ?? null,
  })).filter(row => catalog.action(row.id));
  // A registered handler checks its own records; a device's own target is verified only by an installed contract.
  const noTarget = async () => null;
  return {
    action: id => catalog.action(id),
    inventory: () => catalog.inventory(),
    permissions: () => permissions,
    contractOperation: selector => operations.get(key(selector)) ?? null,
    contractResolver: name => (typeof name === 'string' && (name === 'registered.dispatch' || Object.hasOwn(installedContracts.resolvers, name)) ? noTarget : null),
  };
}

// The money permissions take a personal allow or deny, as they do once that surface is cut over.
const judgedSurfaces = { surface: () => ({ enabledFor: () => true, revisionFor: () => 1 }) };

export function createUnscopedPolicyAdministration({ configService, dataService, clock = Date.now, readMode, authorize, sessionLive, logger = null }) {
  let advise = null;
  let built = null;
  const proofs = new Map();

  function administration() {
    if (built) return built;
    const { runtime, manifests, surveyed } = readAccessRules({ configService, dataService, clock, advise, logger });
    const store = runtime.savedPolicies;
    // The saved policy, or the proposal until one is saved: what the judge reads, never kept.
    const policies = {
      read: id => { const saved = store.read(id); return saved.revision > 0 ? saved : runtime.proposedPolicy(id); },
      readForDecision: id => { const saved = store.readForDecision(id); return saved.revision > 0 ? saved : runtime.proposedPolicy(id); },
      activate: (...args) => store.activate(...args),
      recoverySnapshot: (...args) => store.recoverySnapshot(...args),
    };
    const accessService = new AccessService({
      catalog: runtime.catalog, policies, memberships: runtime.directory, clock, audit: runtime.audit,
      telemetry: new AccessTelemetry({ logger: null, catalog: runtime.catalog }),
      installationAuthority: runtime.accessService.installationAuthority,
    });
    const api = createPolicyAdministration({ dataService, configService, browserCutover: judgedSurfaces, runtime: {
      ...runtime, policies, accessService, catalog: declaredCatalog(runtime.catalog, manifests),
      profileForHousehold(id, personId) {
        if (runtime.memberships.read(id) || runtime.registry.enrolled()) return runtime.profileForHousehold(id, personId);
        // Before import only the legacy directory belonging to this proposed member can supply a name.
        const member = runtime.directory.member(id, personId);
        return member?.storageKey === personId ? runtime.accounts.readLegacyIdentity(personId).profile : null;
      },
      sessionStore: { resolve: ({ sid, accountId }) => {
        const person = runtime.directory.forAccount(runtime.primary, accountId)?.personId;
        const held = person + ' ' + sid;
        return sessionLive(sid) === true && proofs.has(held) ? { authMethod: 'passkey', proofAt: proofs.get(held) } : null;
      } },
      nfcAssignmentDevices: () => [],
    } });
    // One instance holds the previews waiting to be published. It is built again when the route survey arrives.
    built = { api, runtime, surveyed, invalid: manifests.some(row => row.invalid) };
    return built;
  }

  /** The signed-in person as the access rules know them, or null. */
  function identityOf(req) {
    const { sid, sub } = req.user ?? {};
    if (typeof sid !== 'string' || !sid || typeof sub !== 'string') return null;
    const held = sub + ' ' + sid;
    const identity = administration().runtime.identityFor({ user: req.user });
    if (!identity) return null;
    const now = clock();
    const kept = proofs.get(held);
    const proofAt = kept !== undefined && now - kept < PROOF_KEPT_MS ? kept : now;
    if (proofs.size >= 256 && !proofs.has(held)) proofs.delete(proofs.keys().next().value);
    proofs.set(held, proofAt);
    return { ...identity, session: { ...identity.session, id: sid, proofAt }, evidence: [{ kind: 'session', ref: sid, expiresAt: now + 60_000 }] };
  }

  return {
    /** The route survey, once the server has assembled its routes. */
    setAdvise(survey) { advise = survey; built = null; },
    /** After a save: the policy page's own copy of the member list is read again. */
    forget() { built?.runtime.forgetKept(); },
    /** What the policy gives one caller. Asked of the files each time: a pairing or a place moves no policy revision. */
    coverage(req, question) {
      const { api, runtime } = administration();
      runtime.forgetKept();
      return api.coverage(identityOf(req), question);
    },
    /** `onSaved()` is called once a change is saved, before it is answered. */
    mount(router, { path = '/access', onSaved = null } = {}) {
      const changing = method => method === 'preview' || method === 'activate';
      return mountAdministration(router, { ...Object.fromEntries(['inspect', 'history', 'catalog', 'targets', 'effective', 'preview', 'activate']
        .map(method => [method, (...args) => administration().api[method](...args)])) }, {
        path, includeCatalog: true, identityOf, onSaved,
        async before(req, method) {
          const verdict = await authorize(req);
          if (verdict?.allowed !== true) return { status: verdict?.status ?? 403, body: { code: verdict?.code ?? 'forbidden' } };
          if (changing(method) && readMode().mode !== 'warn') return { status: 409, body: { code: 'read_only_in_off' } };
          // A contract that cannot be read makes its grants look retired. Publishing now would drop them.
          if (changing(method) && administration().invalid) return { status: 503, body: { code: 'contracts_invalid' } };
          return null;
        },
        shape(result, method) {
          if (method !== 'inspect' || result?.status) return result;
          const { mode } = readMode();
          const policySaved = administration().runtime.policySaved(result.householdId);
          if (mode === 'warn') return { ...result, mode, policySaved };
          // Shown, and nothing to change.
          return { ...result, mode, policySaved, canChange: false, roleActions: [], assignmentSubjects: [],
            roles: (result.roles ?? []).map(role => ({ ...role, canChange: false })),
            permissions: (result.permissions ?? []).map(row => ({ ...row, editable: false })) };
        },
        failed(error) { logger?.error?.('access.policy.unavailable', { error: error.message }); },
      });
    },
  };
}
