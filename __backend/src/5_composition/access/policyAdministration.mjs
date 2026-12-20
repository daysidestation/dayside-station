import { currentRequestContext } from '#system/runtime/requestContext.mjs';
import { ResourceRef } from '#domains/access/value-objects/ResourceRef.mjs';
import { contractParentKey } from './contractDispatch.mjs';
import { createAdministration, bindCatalogDispatch } from '../../../../__capabilities/iam/server/public.mjs';

const catalogPath = '/api/v1/admin/access/catalog';
const adminResource = ctx => ctx?.householdId ? { type: 'app', id: 'admin', householdId: ctx.householdId } : null;

function householdPermissions(catalog) {
  return catalog.permissions().filter(permission => permission.scope !== 'system'
    && !permission.effects.some(effect => ['impersonate', 'inject', 'clock', 'provision'].includes(effect)));
}

export const iamContracts = Object.freeze({
  owners: Object.freeze(['__capabilities/iam']),
  resolvers: Object.freeze({ 'iam.admin': adminResource }),
  httpAdapters: Object.freeze(Object.fromEntries(['GET', 'HEAD'].map(method => [
    contractParentKey({ surfaceId: 'http.access', channel: 'http', operation: `${method} ${catalogPath}` }),
    ({ req, dispatch, invoke }) => {
      // The mounted handler verifies the administrator and current session,
      // then uses this closure to resolve and authorize the compiled permission.
      bindCatalogDispatch(req, dispatch);
      return invoke();
    },
  ]))),
});

function householdActions(catalog, browserCutover, householdId, services) {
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
    if (permission) {
      const binding = catalog.contractOperation(permission.operations[0]);
      const requirement = binding?.action === permission.id
        ? binding : binding?.additionalPermissions?.find(row => row.action === permission.id);
      const resolver = catalog.contractResolver(requirement?.resolver);
      rows.push({ ...action, serviceId: permission.serviceId, effects: permission.effects,
        resource: { type: permission.resourceType, id: null, householdId }, editable: false,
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
      default: {
        const entries = operations.filter(row => row.action === action.id);
        if (enabled && entries.length) add('app', 'finance', entries.every(row => row.kind === 'data')
          && !action.authority && !action.checks.length && action.scope === 'household');
      }
    }
  }
  return rows;
}

export function createPolicyAdministration({ runtime, dataService, browserCutover }) {
  const history = id => {
    const committed = (runtime.policies.read(id).changes ?? []).map(row => ({
      kind: 'published', receipt: row.receipt, at: row.at, oldRevision: row.oldRevision, newRevision: row.newRevision,
      actions: row.actions, affectedCount: row.subjects.length,
      ...(row.sourceRevision !== undefined ? { sourceRevision: row.sourceRevision } : {}),
    }));
    const legacy = dataService.household.readStrictEntry('auth/policy-audit', id).value?.entries ?? [];
    return [...committed, ...legacy.map(row => ({
      kind: 'authorization', receipt: row.receipt, at: row.at, revision: row.revision,
    }))];
  };
  return createAdministration({
    ...runtime, history,
    permissions: () => householdPermissions(runtime.catalog),
    catalogVersion: () => runtime.catalog.inventory(),
    current(identity) {
      const { householdId, actor, session } = identity;
      if (!runtime.routes.isCurrent(identity) || runtime.eligibilityConflicts(householdId, identity.membership)) return false;
      const live = runtime.sessionStore.resolve({ householdId, accountId: actor.id, sid: session.id });
      return !!live && live.authMethod === session.authMethod && live.proofAt === session.proofAt;
    },
    actions(id, services) {
      return householdActions(runtime.catalog, browserCutover, id, services);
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
}
