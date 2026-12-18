import { createAdministration } from '../../../../__capabilities/iam/server/public.mjs';
import { hasEligibleSuccessor } from '#apps/auth/MembershipDirectory.mjs';
import { transferHouseholdOwnership } from '#domains/access/services/OwnerSuccession.mjs';

function householdActions(catalog, browserCutover, householdId, services) {
  const finance = browserCutover.surface('finance-household');
  const enabled = finance.enabledFor({ householdId }) && finance.revisionFor(householdId) !== null;
  const { actions, surfaces } = catalog.inventory();
  const operations = surfaces.filter(row => row.surfaceId === 'finance-household' && (row.channel === 'http' || row.action === 'finance.enter'));
  const rows = [];
  for (const action of actions) {
    if (action.scope === 'system' || !action.callerKinds.includes('account')) continue;
    const add = (type, id, editable = false) => rows.push({ ...action, resource: { type, id, householdId }, editable });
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

export function createPolicyAdministration({ runtime, dataService, browserCutover, workloads }) {
  const history = id => dataService.household.readStrictEntry('auth/policy-audit', id).value?.entries ?? [];
  return createAdministration({
    ...runtime, history,
    hasEligibleSuccessor,
    transferOwnership: transferHouseholdOwnership,
    credentialReady(_householdId, member) {
      return Boolean(member.accountId && runtime.accounts.credentialFor(member.accountId)?.passwordDigest);
    },
    async enrollments(ctx) {
      const { householdId } = ctx;
      const entries = dataService.household.readStrictEntry('auth/workloads', householdId).value?.entries ?? [];
      const rows = [];
      for (const { credentialId, id, kind } of entries) {
        if (entries.filter(row => row.credentialId === credentialId).length !== 1) continue;
        try {
          const record = await workloads.metadata({ ctx, householdId, credentialId });
          rows.push({ credentialId, id: record.id, kind: record.kind, version: record.version, revoked: record.revoked });
        } catch (error) {
          if (error.code === 'forbidden') return [];
          if (error.code !== 'credential_not_found') throw error;
          rows.push({ credentialId, id, kind, version: null, revoked: false });
        }
      }
      return rows;
    },
    current(identity) {
      const { householdId, actor, session } = identity;
      return runtime.routes.isCurrent(identity) && !runtime.eligibilityConflicts(householdId, identity.membership)
        && !!runtime.sessionStore.resolve({ householdId, accountId: actor.id, sid: session.id });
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
      const receipt = runtime.audit(event);
      const entry = { receipt, at: Date.now(), revision: event.policyRevision, actor: event.realActor };
      const entries = [entry, ...history(event.householdId)].slice(0, 50);
      return dataService.household.writeAtomic('auth/policy-audit', { entries }, event.householdId);
    },
  });
}
