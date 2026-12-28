import { currentRequestContext } from '#system/runtime/requestContext.mjs';
import { ResourceRef } from '#domains/access/value-objects/ResourceRef.mjs';
import { contractParentKey, supportsExplorerAssumption } from './contractDispatch.mjs';
import { assignmentRole, createAdministration, bindCatalogDispatch, takeCatalogDispatch, describeRoles, rolePermissions, isDelegableRolePermission, ExplorerAssumption, projectAccessHistory } from '../../../../__capabilities/iam/server/public.mjs';
import { pairableScreens } from '#apps/auth/sharedScreen.mjs';
import { YamlServiceCredentialStore } from '#adapters/auth/YamlServiceCredentialStore.mjs';
import { workloadEnrollmentGrants } from '#apps/auth/ServiceCredentialRegistry.mjs';
import { nfcDeviceBinding } from './deviceDispatch.mjs';
import { registeredResolver, routerServesHousehold } from './registeredDispatch.mjs';
import { membershipHistory } from './householdMembership.mjs';

const targetsPath = '/api/v1/admin/access/targets';
export const listsAssignmentTargets = operation => operation === 'GET ' + targetsPath || operation === 'HEAD ' + targetsPath;
const catalogPaths = ['/api/v1/admin/access/catalog', targetsPath, '/api/v1/admin/api-explorer/catalog'];
const catalogOperations = [...catalogPaths.flatMap(path => ['GET', 'HEAD'].map(method => [method, path])), ['POST', '/api/v1/admin/access/effective'], ['POST', '/api/v1/admin/api-explorer/explain'], ['POST', '/api/v1/admin/api-explorer/assumption'], ['DELETE', '/api/v1/admin/api-explorer/assumption']];
const adminResource = ctx => ctx?.householdId ? { type: 'app', id: 'admin', householdId: ctx.householdId } : null;

// With who may call each: a role's pattern covers what a person can use, never what only a device or a service calls.
function householdPermissions(catalog) {
  return catalog.permissions().filter(permission => permission.scope !== 'system'
    && !permission.effects.some(effect => ['impersonate', 'inject', 'clock', 'provision'].includes(effect)))
    .map(permission => {
      const callerKinds = permission.callerKinds ?? catalog.action(permission.id)?.callerKinds;
      return callerKinds ? { ...permission, callerKinds: [...callerKinds] } : permission;
    });
}

export function targetRoleExists(catalog, policy, roleId) {
  return Boolean(assignmentRole(policy, householdPermissions(catalog), roleId));
}

// Registered routes keep their router policy until the full reviewed assembly is
// selected. A pilot can run without enforcement, where those registrations do
// not exist, so it installs only the operations with their own adapters.
export function nativePilotContract(manifest) {
  const operations = manifest.operations.filter(row => !row.registeredDispatch);
  const registered = new Set(manifest.operations.filter(row => row.registeredDispatch).map(row => row.action));
  return { ...manifest, operations, permissions: manifest.permissions.filter(row => !registered.has(row.id)) };
}

export const iamContracts = Object.freeze({
  owners: Object.freeze(['__capabilities/iam']),
  resolvers: Object.freeze({ 'iam.admin': adminResource }),
  httpAdapters: Object.freeze(Object.fromEntries(catalogOperations.map(([method, path]) => [
    contractParentKey({ surfaceId: 'http.access', channel: 'http', operation: `${method} ${path}` }),
    ({ req, dispatch, invoke }) => {
      // The mounted handler verifies the administrator and current session,
      // then uses this closure to resolve and authorize the compiled permission.
      bindCatalogDispatch(req, dispatch);
      return invoke();
    },
  ]))),
});

// Both Admin and Explorer can name the household router that dispatch checks.
// Its own records and the proof needed to use them remain up to the handler.
function registeredRouterTarget(ctx, rule, primary) {
  if (rule?.resolver !== registeredResolver || rule.scope !== 'household' || rule.resourceType !== 'router'
      || !rule.registeredDispatch?.owner || !ctx.householdId
      || !routerServesHousehold(rule.registeredDispatch.owner, ctx.householdId, primary)) return null;
  return { type: 'router', id: rule.registeredDispatch.owner, householdId: ctx.householdId };
}

function householdActions(catalog, browserCutover, householdId, services, primary) {
  const finance = browserCutover.surface('finance-household');
  const enabled = finance.enabledFor({ householdId }) && finance.revisionFor(householdId) !== null;
  const { actions, surfaces } = catalog.inventory();
  const operations = surfaces.filter(row => row.surfaceId === 'finance-household' && (row.channel === 'http' || row.action === 'finance.enter'));
  const rows = [];
  const permissions = new Map(householdPermissions(catalog).map(permission => [permission.id, permission]));
  for (const action of actions) {
    if (action.scope === 'system' || !action.callerKinds.includes('account')) continue;
    const add = (type, id, editable = false) => rows.push({ ...action, resource: { type, id, householdId }, editable });
    const permission = permissions.get(action.id);
    const financial = operations.filter(row => row.action === action.id);
    if (financial.length) {
      // These grants have an existing app-scoped target and cutover-specific
      // editing rule. The compiled resolver is intentionally unavailable to
      // generic discovery; it must not replace the reviewed grant target.
      if (enabled) rows.push({ ...action,
        ...(permission ? { serviceId: permission.serviceId, effects: permission.effects } : {}),
        resource: { type: 'app', id: 'finance', householdId },
        editable: financial.every(row => row.kind === 'data')
          && !action.authority && !action.checks.length && action.scope === 'household',
      });
      continue;
    }
    if (permission) {
      const descriptor = { ...action, serviceId: permission.serviceId, effects: permission.effects,
        resource: { type: permission.resourceType, id: null, householdId }, editable: false };
      if (permission.scope === 'household' && permission.resourceType === 'router') {
        const targets = new Map();
        for (const key of permission.operations) {
          const rule = catalog.contractOperation(key);
          if (rule?.action !== permission.id) continue;
          const target = registeredRouterTarget({ householdId }, rule, primary);
          if (target) targets.set(target.id, target);
        }
        // A permission shared across routers has no single default target.
        // Keep each choice for the matrix without changing assignment scope.
        if (targets.size) {
          const resourceOptions = [...targets.values()];
          rows.push({ ...descriptor, resourceOptions, resource: resourceOptions.length === 1 ? resourceOptions[0] : descriptor.resource });
          continue;
        }
      }
      const binding = catalog.contractOperation(permission.operations[0]);
      const requirement = binding?.action === permission.id
        ? binding : binding?.additionalPermissions?.find(row => row.action === permission.id);
      const resolver = catalog.contractResolver(requirement?.resolver);
      rows.push({ ...descriptor,
        async resolveResource(ctx) {
          try {
            const resolved = await resolver(ctx, {});
            if (!resolved) return null;
            const target = new ResourceRef(resolved);
            if (target.type === permission.resourceType && target.householdId === householdId
                && (permission.scope !== 'person' || target.ownerId)) return target;
          } catch (error) {
            // A target-specific resolver may require operation input. Review
            // retains a conditional decision when no target is verified.
            if (error.code !== 'invalid_access_resource') throw error;
          }
          return null;
        },
      });
      continue;
    }
    switch (action.id) {
      case 'admin.enter': add('app', 'admin'); break;
      case 'access.sessions.manage':
      case 'access.sessions.self': add('sessions', householdId); break;
      case 'access.invite.manage': add('enrollment', householdId); break;
      case 'grants.change': add('policy', householdId); break;
      case 'household.assign': rows.push({ ...action, authority: 'owner', resource: { type: 'person', id: null, householdId } }); break;
      case 'participation.share': rows.push({ ...action, authority: 'owner', resource: { type: 'resource', id: null, householdId } }); break;
      case 'integration.configure':
        for (const row of services) if (row.mode === 'own') {
          rows.push({ ...action, authority: 'admin', resource: { type: 'service', id: row.service, householdId } });
        }
        break;
      default: break;
    }
  }
  return rows;
}

export function createPolicyAdministration({ runtime, dataService, browserCutover, configService }) {
  const primary = configService?.getDefaultHouseholdId?.();
  function enrolledWorkloads(householdId) {
    const permissions = new Map(rolePermissions(runtime.catalog).filter(isDelegableRolePermission).map(entry => [entry.id, entry]));
    if (!permissions.size) return [];
    const entries = dataService.household.readStrictEntry('auth/workloads', householdId).value?.entries ?? [];
    const repository = new YamlServiceCredentialStore({ dataService, householdIds: () => [householdId] });
    const devices = enrolledDevices(householdId);
    return entries.filter(row => ['service', 'device'].includes(row.kind)
      && entries.filter(other => other.kind === row.kind && other.id === row.id).length === 1
      && entries.filter(other => other.credentialId === row.credentialId).length === 1).flatMap(row => {
      const principal = repository.read(householdId, row.credentialId);
      const device = row.kind === 'device' ? devices.find(device => device.principal.credentialId === row.credentialId) : null;
      const grants = workloadEnrollmentGrants(principal, row, runtime.accessService.clock()).filter(grant => {
        const permission = permissions.get(grant.action);
        const action = runtime.catalog.action(grant.action);
        return permission && permission.resourceType === grant.resource.type && action?.callerKinds.includes(row.kind)
          && (row.kind === 'service' || device && grant.resource.type === 'device' && grant.resource.id === row.id
            && permission.serviceId === 'nfc' && (device.nfcAdmin || grant.action === 'nfc.taps.submit'));
      });
      if (!grants.length) return [];
      return [{ kind: row.kind, id: row.id, label: typeof row.label === 'string' && row.label.trim() ? row.label : row.id,
        category: row.kind === 'service' && row.category === 'agent' ? 'agent' : row.kind,
        version: principal.version, grants, ...(device ? { deviceOwner: device.principal.owner, binding: nfcDeviceBinding(device.principal) } : {}) }];
    });
  }

  function enrolledDevices(householdId) {
    return householdPermissions(runtime.catalog).some(entry => entry.serviceId === 'nfc')
      ? runtime.nfcAssignmentDevices?.(householdId) ?? [] : [];
  }

  // Only relationships explicitly naming this household can identify an
  // external account. Every role leaf and the exact target must be shared.
  function externalSubject(identity, accountId, role, resource) {
    if (!resource) return null;
    const state = runtime.delegation.snapshot();
    for (const share of state?.shares ?? []) {
      if (share.hostId !== identity.householdId) continue;
      const member = runtime.directory.member(share.homeId, share.personId);
      if (member?.accountId !== accountId || member.householdId === identity.householdId) continue;
      if (role.permissions.every(entry => runtime.delegation.participationFor(member.personId, identity.householdId, entry.id, runtime.accessService.clock(), resource.id))) {
        return { ...member, external: true };
      }
    }
    return null;
  }

  async function eligibleTargets(identity, role) {
    const { householdId } = identity;
    if (!role.permissions.length || role.permissions.some(entry => entry.serviceId !== 'nfc' || entry.resourceType !== 'device')) return [];
    const candidates = enrolledDevices(householdId);
    const targets = [];
    for (const { principal, enrollment, label, nfcAdmin } of candidates) {
      const candidate = { type: 'device', id: principal.id, householdId };
      const ctx = { householdId, actor: { kind: 'device', id: principal.id }, surface: 'service',
        deviceOwner: principal.owner, nfcBinding: nfcDeviceBinding(principal) };
      const allowed = grant => (grant.effect === undefined || grant.effect === 'allow') && grant.grantee?.kind === 'device'
        && grant.grantee.id === candidate.id && grant.scope === 'resource'
        && grant.resource?.type === candidate.type && grant.resource.id === candidate.id;
      let target;
      for (const entry of role.permissions) {
        if ((!nfcAdmin && entry.id !== 'nfc.taps.submit')
            || !principal.grants.some(grant => grant.action === entry.id && allowed(grant))
            || !enrollment.grants?.some(grant => grant.action === entry.id && allowed(grant))) {
          target = null;
          break;
        }
        const operation = runtime.catalog.contractOperation(entry.operations[0]);
        const binding = operation?.action === entry.id ? operation : operation?.additionalPermissions?.find(row => row.action === entry.id);
        const resolver = runtime.catalog.contractResolver(binding?.resolver);
        const resolved = resolver && await resolver(ctx, { deviceId: principal.id });
        if (!resolved || resolved.type !== candidate.type || resolved.id !== candidate.id
            || resolved.householdId !== householdId || resolved.binding !== ctx.nfcBinding) {
          target = null;
          break;
        }
        target = { ...resolved, label };
      }
      if (target) targets.push(target);
    }
    return targets;
  }
  async function workloadTargets(identity, role, subject) {
    if (!role?.permissions.length || role.future.length) return [];
    const workload = enrolledWorkloads(identity.householdId).find(row => row.kind === subject.kind && row.id === subject.id);
    if (!workload) return [];
    const candidates = workload.kind === 'device' ? await eligibleTargets(identity, role)
      : workload.grants.map(grant => ({ ...grant.resource, householdId: identity.householdId, label: grant.resource.id }));
    const verified = [];
    for (const target of candidates) {
      const grants = role.permissions.map(entry => workload.grants.find(grant => grant.action === entry.id
        && grant.resource.type === target.type && grant.resource.id === target.id));
      if (grants.some(grant => !grant)) continue;
      let resource = target;
      if (workload.kind === 'service') {
        const ctx = { householdId: identity.householdId, actor: { kind: workload.kind, id: workload.id },
          surface: 'service', credentialGrants: grants };
        // Use only enrollment-selected IDs. The registered resolver must
        // independently recognize the exact target under this household.
        for (const entry of role.permissions) {
          const operation = runtime.catalog.contractOperation(entry.operations[0]);
          const binding = operation?.action === entry.id ? operation : operation?.additionalPermissions?.find(row => row.action === entry.id);
          const resolver = runtime.catalog.contractResolver(binding?.resolver);
          const resolved = resolver && await resolver(ctx, { id: target.id, deviceId: target.id });
          if (!resolved || resolved.householdId !== identity.householdId || resolved.type !== target.type || resolved.id !== target.id
              || (entry.scope === 'person' && !resolved.ownerId)) {
            resource = null;
            break;
          }
          let verifiedResource;
          try { verifiedResource = new ResourceRef(resolved); }
          catch (error) {
            if (error.code !== 'invalid_access_resource') throw error;
            resource = null;
            break;
          }
          if (resource !== target && (resource.ownerId !== verifiedResource.ownerId || resource.binding !== verifiedResource.binding)) {
            resource = null;
            break;
          }
          resource = { ...verifiedResource, label: target.label };
        }
      }
      if (resource) verified.push({ ...resource, deviceOwner: workload.deviceOwner, workloadBinding: grants[0].workloadBinding, credentialGrants: grants });
    }
    return verified;
  }

  const history = (id, policy = runtime.policies.read(id)) => projectAccessHistory({
    policy, members: runtime.directory.snapshot(id).members,
    screens: pairableScreens((configService?.getDevicePages ?? configService?.getHouseholdDevices)?.call(configService, id)),
    personName(personId) {
      try {
        const profile = runtime.profileForHousehold(id, personId);
        return profile?.household_id && profile.household_id !== id ? null : profile?.display_name;
      } catch { return null; }
    },
    authorizations: dataService.household.readStrictEntry('auth/policy-audit', id).value?.entries ?? [],
    membership: membershipHistory(dataService, id),
  });
  const current = identity => {
    const { householdId, actor, session } = identity;
    if (!runtime.routes.isCurrent(identity) || runtime.eligibilityConflicts(householdId, identity.membership)) return false;
    const live = runtime.sessionStore.resolve({ householdId, accountId: actor.id, sid: session.id });
    return !!live && live.authMethod === session.authMethod && live.proofAt === session.proofAt;
  };
  const assumption = new ExplorerAssumption({
    clock: runtime.accessService.clock,
    current,
    revision: householdId => runtime.policies.readForDecision(householdId).revision,
    environment: () => process.env.DAYSIDE_ENV ?? 'production',
    audit: event => runtime.audit({ ...event, requestId: currentRequestContext()?.requestId }),
    async authorize({ identity, roleId, subjectId, resource, expiresAt }) {
      const policy = runtime.policies.readForDecision(identity.householdId);
      const ctx = { ...identity, surface: 'browser' };
      const canAssume = await runtime.accessService.explain({ ctx, policy, action: 'explorer.assume', resource: adminResource(ctx) });
      if (canAssume.effect !== 'allow' || canAssume.conditional) return null;
      const subject = runtime.directory.forAccount(ctx.householdId, subjectId);
      if (!subject?.active || runtime.eligibilityConflicts(ctx.householdId, subject)) return null;
      // Another account must independently approve this exact selection. The
      // existing support-count protocol continues to have its own strict limits.
      const approval = subjectId !== identity.actor.id
        ? await runtime.explorerApproval?.({ identity, roleId, subject, resource, expiresAt }) : null;
      if (subjectId !== identity.actor.id && !approval) return null;
      const permissions = rolePermissions(runtime.catalog);
      const role = describeRoles(policy, permissions).find(row => row.id === roleId);
      if (!role) return null;
      const entries = [...new Set([...role.direct, ...role.inherited.map(row => row.action)])];
      const actions = [];
      for (const action of entries) {
        const permission = permissions.find(row => row.id === action);
        const descriptor = runtime.catalog.action(action);
        if (!isDelegableRolePermission(permission) || permission.resourceType !== resource.type
            || !descriptor.callerKinds.includes('account') || !descriptor.surfaces.includes('browser')
            || !descriptor.proof.includes('session')) continue;
        const targets = await Promise.all(permission.operations.filter(supportsExplorerAssumption).map(row => {
          const binding = runtime.catalog.contractOperation(row);
          const requirement = binding?.action === action ? binding : binding?.additionalPermissions?.find(entry => entry.action === action);
          return resolveTarget(ctx, requirement ?? {}, { id: resource.id });
        }));
        if (!targets.some(target => target && ['type', 'id', 'householdId', 'ownerId', 'binding']
          .every(key => (target[key] ?? null) === (resource[key] ?? null)))) continue;
        const ceiling = await runtime.accessService.explain({ ctx, policy, action, resource });
        if (ceiling.effect === 'allow' && !ceiling.conditional) actions.push(action);
      }
      return { subject, actions, approver: approval?.approver, expiresAt: Math.min(approval?.expiresAt ?? Infinity,
        ...identity.evidence.filter(proof => proof.kind === 'session').map(proof => proof.expiresAt), identity.session.proofAt + 300000) };
    },
  });
  runtime.explorerAssumption = assumption;
  const administration = createAdministration({
    ...runtime, clock: runtime.accessService.clock, history, eligibleTargets, externalSubject, workloadTargets, enrolledWorkloads,
    // A registered service checks its own records and offers no target to pick,
    // so a role made of these permissions is assigned across the household.
    householdWide: entry => entry.resourceType === 'household' || entry.operations.length > 0
      && entry.operations.every(row => {
        const operation = runtime.catalog.contractOperation(row);
        return Boolean(operation?.registeredDispatch) && operation.action === entry.id;
      }),
    externalSubjects(identity) {
      const subjects = new Map();
      for (const share of runtime.delegation.snapshot()?.shares ?? []) {
        if (share.hostId !== identity.householdId || !runtime.delegation.participationFor(
          share.personId, identity.householdId, share.action, runtime.accessService.clock(), share.resource)) continue;
        const member = runtime.directory.member(share.homeId, share.personId);
        if (member?.ageClass === 'adult' && member.accountId && member.accountId !== identity.actor.id) {
          subjects.set(member.accountId, { kind: 'account', id: member.accountId, label: member.personId + ' (external)' });
        }
      }
      return [...subjects.values()];
    },
    targetVersion(householdId) {
      // The version is consumed by the existing preview/publication fingerprint
      // at both write-boundary checks. Persist no enrollment or credential data.
      const shares = (runtime.delegation.snapshot()?.shares ?? []).filter(row => row.hostId === householdId);
      return [
        enrolledWorkloads(householdId),
        enrolledDevices(householdId).map(({ principal, enrollment, label, nfcAdmin }) => ({
          binding: nfcDeviceBinding(principal), version: principal.version, grants: principal.grants,
          enrollment, label, nfcAdmin,
        })),
        shares.map(share => [share, runtime.directory.member(share.homeId, share.personId), share.expiresAt > runtime.accessService.clock()]),
      ];
    },
    matrixActions(householdId) {
      return householdPermissions(runtime.catalog).map(entry => ({
        ...runtime.catalog.action(entry.id), resource: { type: entry.resourceType, id: null, householdId },
      }));
    },
    // What the editors leave out, such as the installation's own permissions. A review of one caller names them too.
    unlistedActions(householdId) {
      const listed = new Set(householdPermissions(runtime.catalog).map(entry => entry.id));
      return runtime.catalog.permissions().filter(entry => !listed.has(entry.id) && runtime.catalog.action(entry.id)).map(entry => ({
        ...runtime.catalog.action(entry.id),
        resource: { type: entry.resourceType, id: null, householdId: entry.scope === 'system' ? null : householdId },
      }));
    },
    permissions: () => householdPermissions(runtime.catalog),
    catalogVersion: () => runtime.catalog.inventory(),
    current,
    actions(id, services) {
      return householdActions(runtime.catalog, browserCutover, id, services, primary);
    },
    services(id) {
      const ceilings = dataService.system.readStrict('config/auth')?.iam?.integrationCeilings ?? {};
      const state = runtime.delegation.snapshot();
      return (state?.integrations ?? []).filter(row => row.householdId === id && row.mode !== 'disabled'
        && ceilings[row.service]?.includes(row.mode)
        && (state.ceilings?.find(limit => limit.service === row.service)?.modes ?? [row.mode]).includes(row.mode))
        .map(({ service, mode }) => ({ service, mode }));
    },
    audit(event) {
      try {
        const receipt = runtime.audit({ ...event, requestId: currentRequestContext()?.requestId });
        if (!receipt) throw Error('Missing receipt');
        return receipt;
      } catch {
        runtime.accessService.telemetry.start().finish({ effect: 'unavailable', reason: 'audit_failed', policyRevision: event.policyRevision });
        return false;
      }
    },
  });
  async function explorerNfcTargets(ctx, rule) {
    const entry = runtime.catalog.permissions().find(permission => permission.id === rule.action);
    if (!entry) return [];
    return (await eligibleTargets(ctx, { permissions: [entry], future: [] }))
      .filter(target => target.ownerId === ctx.membership.personId);
  }
  async function resolveTarget(ctx, rule, params) {
    const router = registeredRouterTarget(ctx, rule, primary);
    if (router) return router;
    const resolver = runtime.catalog.contractResolver(rule.resolver);
    if (!resolver) return null;
    if (rule.resolver === 'nfc.device') {
      return (await explorerNfcTargets(ctx, rule)).find(target => target.id === params.deviceId) ?? null;
    }
    return resolver(ctx, params);
  }
  return { ...administration, explorer: {
    catalog: runtime.catalog, accessService: runtime.accessService, policies: runtime.policies, current, resolveTarget,
    takeDispatch: takeCatalogDispatch, assumption,
    roleIds: policy => describeRoles(policy, rolePermissions(runtime.catalog), { validatePermissions: false }).map(role => role.id),
    async discoverTargets(ctx, rule, policy) {
      if (rule.resolver === 'nfc.device') return explorerNfcTargets(ctx, rule);
      const names = [...rule.operation.matchAll(/:([A-Za-z][A-Za-z0-9_]*)/g)].map(match => match[1]);
      if (names.length !== 1) return [];
      const ids = new Set([...policy.grants, ...policy.assignments ?? []].filter(row => row.resource?.type === rule.resourceType
        && (row.action === undefined || row.action === rule.action)).map(row => row.resource.id));
      return Promise.all([...ids].map(id => resolveTarget(ctx, rule, { [names[0]]: id })));
    },
  } };
}
