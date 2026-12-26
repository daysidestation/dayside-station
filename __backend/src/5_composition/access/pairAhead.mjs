import { YamlServiceCredentialStore, NodeServiceCredentialSecrets } from '#adapters/auth/YamlServiceCredentialStore.mjs';
import { ServiceCredentialRegistry } from '#apps/auth/ServiceCredentialRegistry.mjs';
import { AuthorizationError } from '#apps/common/errors/SemanticErrors.mjs';
import { expandRolesToApps } from '#api/middleware/permissionGate.mjs';
import { markHttpMiddleware } from '#system/http/terminalHttpMount.mjs';

const COOKIE = '__Host-dayside_station=';

/**
 * Pairing screens before the access rules are enforced, so none is locked out on
 * the day they are. A pairing opens one thing: a screen named in `hardware/device-activity`
 * may say what is happening on it, or read what another named one says. For the rest
 * today's checks still decide, and warning mode reads it to say what the screen would lose.
 * __docs/reference/iam/shared-screens.md
 */
export function createPairAhead({ dataService, householdId, clock, logger, roles = {}, sealWith = null }) {
  const approved = new WeakSet();
  const registry = new ServiceCredentialRegistry({
    repository: new YamlServiceCredentialStore({ dataService, householdIds: () => [householdId], logger }),
    secrets: new NodeServiceCredentialSecrets({ sealWith }), now: clock, logger,
    runManagementAuthorized({ ctx }, effect) {
      if (!approved.has(ctx)) throw new AuthorizationError('Pairing needs a signed-in administrator', { code: 'forbidden' });
      return effect();
    },
  });

  /** The paired screen whose own page sent this request, read again on every call. Null for anybody else. */
  async function pagesScreen(req) {
    const here = 'https://' + req.get('Host')?.toLowerCase();
    const origin = req.get('Origin');
    const cookies = (req.get('Cookie') ?? '').split(';').map(part => part.trim()).filter(part => part.startsWith(COOKIE));
    if (!req.secure || req.user || req.authIdentity || req.householdId !== householdId || cookies.length !== 1
        || (origin === undefined ? req.method !== 'GET' : origin !== here)
        || ['cross-site', 'same-site'].includes(req.get('Sec-Fetch-Site'))) return null;
    const screen = await registry.verifyStation(cookies[0].slice(COOKIE.length), householdId);
    if (screen?.kind !== 'device' || screen.householdId !== householdId) return null;
    // A page that says it is another device is not believed about either.
    return req.deviceIdSource === 'header' && req.deviceId !== 'fleet:' + screen.id ? null : screen;
  }

  return {
    registry,
    /**
     * What the installed dispatcher gives the activity routes once the rules are enforced. Until then there is no
     * household policy to ask, so this is narrower: one named device at a time, and never the whole fleet.
     */
    activities: () => markHttpMiddleware((req, _res, next) => {
      req.activityAccess = async (deviceId) => {
        const screen = await pagesScreen(req);
        if (!screen || !req.activityRollout?.canPublish(householdId, deviceId)) return null;
        if (req.method === 'POST') {
          return screen.id === deviceId ? { deviceId, connectionId: JSON.stringify([householdId, deviceId, screen.credentialId, screen.version, screen.bindingRevision]) } : null;
        }
        if (req.method !== 'GET' || !req.activityRollout.canRead(householdId, screen.id)) return null;
        return { policyRevision: 0, fullQueue: true, canView: (_entry, definition) => definition.privacy === 'household', canViewItem: () => true };
      };
      next();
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
