import { YamlServiceCredentialStore, NodeServiceCredentialSecrets } from '#adapters/auth/YamlServiceCredentialStore.mjs';
import { ServiceCredentialRegistry } from '#apps/auth/ServiceCredentialRegistry.mjs';
import { AuthorizationError } from '#apps/common/errors/SemanticErrors.mjs';
import { expandRolesToApps } from '#api/middleware/permissionGate.mjs';
import { markHttpMiddleware } from '#system/http/terminalHttpMount.mjs';

const COOKIE = '__Host-dayside_station=';

/**
 * Pairing screens before the access rules are enforced, so none is locked out on
 * the day they are. A pairing opens one thing: a screen named in `hardware/device-activity`
 * may say what is happening on it, or read what another named one says. A signed-in
 * administrator reads the same screens, one or all of them, and never reports. Whoever may read a screen's session
 * (`GET /device/:id/session`) reads the same facts as activities, and no others. For the rest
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

  // What today's gate asks before any command to a device, so an activity offers its actions to nobody it would refuse.
  const usesDevices = req => expandRolesToApps(req.roles ?? [], roles).some(app => app === '*' || app === 'device');

  /** The house network gives roles too, so only the roles of the sign-in count. */
  const administers = ({ user, householdId: home }) => Boolean(home === householdId && user?.sub && user.sid
    && expandRolesToApps(user.roles ?? [], roles).some(app => app === '*' || app === 'admin'));

  /** Who may read what is on every screen, lesson results included: administrators, until a household policy says more. */
  const person = req => Boolean(administers(req) && !req.screen && (!req.user.hid || req.user.hid === householdId) && usesDevices(req)
    && !['cross-site', 'same-site'].includes(req.get('Sec-Fetch-Site')));

  const reader = req => ({ policyRevision: 0, fullQueue: true, canControl: () => usesDevices(req),
    canView: (_entry, definition) => definition.privacy === 'household', canViewItem: () => true });

  /** What a screen's session says to anybody today's device gate lets through: what plays, and the open document. */
  const IN_SESSION = new Set(['media.playback', 'reading.session']);
  const sessionReader = req => (req.householdId === householdId && !req.screen && usesDevices(req)
    && !['cross-site', 'same-site'].includes(req.get('Sec-Fetch-Site'))
    ? { policyRevision: 0, fullQueue: false, canControl: () => true, canView: entry => IN_SESSION.has(entry.schema), canViewItem: () => true } : null);

  return {
    registry,
    /**
     * What the installed dispatcher gives the activity routes once the rules are enforced. Until then there is no
     * household policy to ask, so this is narrower: a screen reads one named device at a time, and never the whole fleet.
     */
    activities: () => markHttpMiddleware((req, _res, next) => {
      req.activityAccess = async (deviceId) => {
        if (req.method === 'GET' && person(req)) {
          return deviceId === undefined || req.activityRollout?.canPublish(householdId, deviceId) ? reader(req) : null;
        }
        const screen = await pagesScreen(req);
        if (req.method === 'GET' && !(screen && req.activityRollout?.canRead(householdId, screen.id))) {
          return deviceId === undefined || req.activityRollout?.canPublish(householdId, deviceId) ? sessionReader(req) : null;
        }
        if (!screen || !req.activityRollout?.canPublish(householdId, deviceId)) return null;
        if (req.method === 'POST') {
          return screen.id === deviceId ? { deviceId, connectionId: JSON.stringify([householdId, deviceId, screen.credentialId, screen.version, screen.bindingRevision]) } : null;
        }
        return req.method === 'GET' ? reader(req) : null;
      };
      next();
    }),
    /**
     * A person signed in as an administrator, by the sign-in alone: a pairing outlives the roles the house network gives.
     */
    identify(req) {
      if (!administers(req)) return null;
      const ctx = Object.freeze({ householdId, actor: Object.freeze({ kind: 'account', id: req.user.sub }) });
      approved.add(ctx);
      return ctx;
    },
  };
}
