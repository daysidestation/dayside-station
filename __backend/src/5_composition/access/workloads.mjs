import { YamlServiceCredentialStore, NodeServiceCredentialSecrets } from '#adapters/auth/YamlServiceCredentialStore.mjs';
import { ServiceCredentialRegistry } from '#apps/auth/ServiceCredentialRegistry.mjs';
import { AuthorizationError } from '#apps/common/errors/SemanticErrors.mjs';
import { InfrastructureError } from '#system/utils/errors/InfrastructureError.mjs';
import { requireRecentProof } from '../../../../__capabilities/iam/server/public.mjs';

export function createWorkloads({ runtime, dataService, householdIds, logger }) {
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
    secrets: new NodeServiceCredentialSecrets(), now: Date.now, logger,
    resolveMembership: member, resolveEnrollment: enrollment,
    async runManagementAuthorized({ ctx, householdId, publication, operation }, effect) {
      const request = {
        ctx: { ...ctx, surface: 'browser' }, action: 'grants.change',
        resource: { type: 'policy', id: householdId, householdId },
        revalidate: () => ctx.actor?.kind === 'account' && ctx.membership?.householdId === householdId
          && ctx.membership.roles.some(role => role === 'admin' || role === 'owner')
          && requireRecentProof(ctx.session, 'grants.change', Date.now()) === 'allow'
          && runtime.routes.isCurrent(ctx) && !runtime.eligibilityConflicts(householdId, ctx.membership)
          && !!runtime.sessionStore.resolve({ householdId, accountId: ctx.actor.id, sid: ctx.session.id })
          && (!publication?.owner || publication.revoked ||
            member(householdId, publication.owner.personId)?.accountId === publication.owner.accountId),
      };
      if (operation === 'metadata') {
        const decision = await runtime.accessService.authorize(request.ctx, request.action, request.resource);
        if (decision.effect === 'unavailable') throw new InfrastructureError('Credential authorization unavailable');
        if (decision.effect !== 'allow' || !request.revalidate()) {
          throw new AuthorizationError('Credential inspection refused', { code: 'forbidden' });
        }
        return effect();
      }
      return runtime.accessService.runAuthorized(request, effect);
    },
  });
}
