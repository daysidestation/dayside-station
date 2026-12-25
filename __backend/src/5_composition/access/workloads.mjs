import { YamlServiceCredentialStore, NodeServiceCredentialSecrets } from '#adapters/auth/YamlServiceCredentialStore.mjs';
import { ServiceCredentialRegistry } from '#apps/auth/ServiceCredentialRegistry.mjs';
import { requireRecentProof } from '../../../../__capabilities/iam/server/public.mjs';

/** What the household configured for its services. Read each time, so an edit in Admin applies at once. */
export function serviceFacts({ configService }) {
  return () => {
    let hub = null;
    try { hub = configService.reloadHouseholdAppConfig?.(null, 'playback-hub'); } catch { /* With no readable list, the hub may switch nothing. */ }
    const devices = Array.isArray(hub?.devices) ? hub.devices : [];
    return {
      switches: devices.map(row => row?.ha_entity_id).filter(id => typeof id === 'string' && id.startsWith('switch.')),
      alertService: String(hub?.alerts?.channels?.ha_notify?.service ?? '').replace(/^notify\./, '') || null,
    };
  };
}

export function createWorkloads({ runtime, dataService, householdIds, sealWith = null, logger }) {
  const enrollment = (householdId, credentialId) => {
    const entries = dataService.household.readStrictEntry('auth/workloads', householdId).value?.entries;
    const matches = entries?.filter(row => row.credentialId === credentialId);
    return matches?.length === 1 ? matches[0] : null;
  };
  const member = (householdId, personId) => {
    const row = runtime.directory.member(householdId, personId);
    return row?.householdId === householdId && row.accountId &&
      runtime.directory.forAccount(householdId, row.accountId)?.personId === personId ? row : null;
  };
  return new ServiceCredentialRegistry({
    repository: new YamlServiceCredentialStore({ dataService, householdIds, logger }),
    secrets: new NodeServiceCredentialSecrets({ sealWith }), now: () => runtime.accessService.clock(), logger,
    resolveMembership: member, resolveEnrollment: enrollment,
    resolveWorkloadEnrollment(householdId, credentialId) {
      const entries = dataService.household.readStrictEntry('auth/workloads', householdId).value?.entries ?? [];
      const matches = entries.filter(row => row.credentialId === credentialId);
      const match = matches.length === 1 ? matches[0] : null;
      return match && entries.filter(row => row.kind === match.kind && row.id === match.id).length === 1 ? match : null;
    },
    runManagementAuthorized({ ctx, householdId, publication }, effect) {
      return runtime.accessService.runAuthorized({
        ctx: { ...ctx, surface: 'browser' }, action: 'grants.change',
        resource: { type: 'policy', id: householdId, householdId },
        revalidate: () => ctx.actor?.kind === 'account' && ctx.membership?.householdId === householdId
          && ctx.membership.roles.some(role => role === 'admin' || role === 'owner')
          && requireRecentProof(ctx.session, 'grants.change', runtime.accessService.clock()) === 'allow'
          && runtime.routes.isCurrent(ctx) && !runtime.eligibilityConflicts(householdId, ctx.membership)
          && !!runtime.sessionStore.resolve({ householdId, accountId: ctx.actor.id, sid: ctx.session.id })
          && (!publication?.owner || publication.revoked ||
            member(householdId, publication.owner.personId)?.accountId === publication.owner.accountId),
      }, effect);
    },
  });
}
