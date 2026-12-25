import { YamlServiceCredentialStore, NodeServiceCredentialSecrets } from '#adapters/auth/YamlServiceCredentialStore.mjs';
import { ServiceCredentialRegistry } from '#apps/auth/ServiceCredentialRegistry.mjs';
import { AuthorizationError } from '#apps/common/errors/SemanticErrors.mjs';
import { expandRolesToApps } from '#api/middleware/permissionGate.mjs';

/**
 * Pairing screens before the access rules are enforced, so none is locked out on
 * the day they are. A pairing opens nothing yet: today's checks still decide, and
 * warning mode reads it to say what the screen would lose.
 * __docs/reference/iam/shared-screens.md
 */
export function createPairAhead({ dataService, householdId, clock, logger, roles = {}, sealWith = null }) {
  const approved = new WeakSet();
  return {
    registry: new ServiceCredentialRegistry({
      repository: new YamlServiceCredentialStore({ dataService, householdIds: () => [householdId], logger }),
      secrets: new NodeServiceCredentialSecrets({ sealWith }), now: clock, logger,
      runManagementAuthorized({ ctx }, effect) {
        if (!approved.has(ctx)) throw new AuthorizationError('Pairing needs a signed-in administrator', { code: 'forbidden' });
        return effect();
      },
    }),
    /**
     * A person signed in as an administrator. The house network gives roles too, and
     * a pairing outlives that arrangement, so only the roles of the sign-in count.
     */
    identify(req) {
      const { user } = req;
      if (req.householdId !== householdId || !user?.sub || !user.sid
          || !expandRolesToApps(user.roles ?? [], roles).some(app => app === '*' || app === 'admin')) return null;
      const ctx = Object.freeze({ householdId, actor: Object.freeze({ kind: 'account', id: user.sub }) });
      approved.add(ctx);
      return ctx;
    },
  };
}
