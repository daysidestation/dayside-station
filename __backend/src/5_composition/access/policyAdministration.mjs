import { YamlConfigFileStore } from '#adapters/persistence/yaml/YamlConfigFileStore.mjs';
import { FilesystemAssetProbe } from '#adapters/runtime/FilesystemAssetProbe.mjs';
import { createAdministration } from '../../../../__capabilities/iam/server/public.mjs';
import { hasEligibleSuccessor } from '#apps/auth/MembershipDirectory.mjs';
import { transferHouseholdOwnership } from '#domains/access/services/OwnerSuccession.mjs';

// Only the activated State Gates graph is authoritative. An edited configuration
// file may have failed validation or may still be awaiting activation.
export function householdBindingReferences(configService, householdId, now) {
  const path = name => configService.getHouseholdPath(name, householdId);
  // Match the household screen catalog: devices.yml keys identify devices,
  // and the location of each enabled device identifies its room.
  const devices = new Set();
  const rooms = new Set();
  for (const [id, device] of Object.entries(configService.getHouseholdDevices(householdId)?.devices ?? {})) {
    if (!device || typeof device !== 'object' || Array.isArray(device)
        || device.enabled === false || device.active === false || device.disabled === true) continue;
    devices.add(id);
    if (typeof device.location === 'string' && device.location.trim()) rooms.add(device.location.trim());
  }
  const configured = (kind, id) => (kind === 'device' && devices.has(id)) || (kind === 'room' && rooms.has(id));
  const dir = path('content-filter/profiles');
  const profiles = new YamlConfigFileStore().listYamlFiles(dir, dir)
    .filter(entry => entry.path === entry.name && /^[a-z0-9_-]+\.yml$/.test(entry.name))
    .map(entry => entry.name.slice(0, -4)).sort();
  const stateFile = path('state-gates/current.json');
  const assets = new FilesystemAssetProbe();
  const state = assets.exists(stateFile) ? assets.readJson(stateFile) : null;
  const snapshot = state?.schema === 'dayside.state-gates-state/v2' ? state.projection : null;
  const active = snapshot?.activePolicyCandidate;
  const entitlements = [];
  for (const [id, definition] of Object.entries(active?.entitlements ?? {})) {
    const gate = active.gates?.[definition.gateId];
    if (!gate || id !== definition.capabilityId || !['fail_open', 'fail_closed'].includes(definition.failurePosture)) continue;
    const periods = [];
    for (const { capabilityId, period } of snapshot.decisions ?? []) {
      if (id !== capabilityId || !period || !gate.periodKinds?.includes(period.kind)
          || !Number.isFinite(period.startsAt) || period.startsAt > now
          || (period.endsAt != null && (!Number.isFinite(period.endsAt) || period.endsAt <= now))) continue;
      if (!periods.some(row => row.kind === period.kind && row.id === period.id)) {
        periods.push({ kind: period.kind, id: period.id });
      }
    }
    entitlements.push({ capabilityId: id, failurePosture: definition.failurePosture, periods });
  }
  return {
    profiles, entitlements, gatesRevision: active?.policyRevision ?? null, gatesDigest: active?.digest ?? null,
    target: ({ kind, id }) => configured(kind, id),
    resource: ({ type, id }) => configured(type, id),
    profile: id => profiles.includes(id),
    entitlement: id => entitlements.some(row => row.capabilityId === id),
  };
}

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
      if (!receipt) return false;
      const entry = { receipt, at: Date.now(), revision: event.policyRevision, actor: event.realActor };
      const entries = [entry, ...history(event.householdId)].slice(0, 50);
      return dataService.household.writeAtomic('auth/policy-audit', { entries }, event.householdId);
    },
  });
}
