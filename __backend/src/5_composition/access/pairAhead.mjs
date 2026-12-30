import { YamlServiceCredentialStore, NodeServiceCredentialSecrets } from '#adapters/auth/YamlServiceCredentialStore.mjs';
import { ServiceCredentialRegistry } from '#apps/auth/ServiceCredentialRegistry.mjs';
import { AuthorizationError } from '#apps/common/errors/SemanticErrors.mjs';
import { expandRolesToApps } from '#api/middleware/permissionGate.mjs';
import { bindMeetingAccess } from '#api/v1/routers/device.mjs';
import { markHttpMiddleware } from '#system/http/terminalHttpMount.mjs';

import { sharedScreenMatches } from '#apps/auth/sharedScreen.mjs';

const COOKIE = '__Host-dayside_station=';

/**
 * Pairing screens before the access rules are enforced, so none is locked out on
 * the day they are. A pairing opens one thing: a screen named in `hardware/device-activity`
 * may say what is happening on it, or read what another named one says. A signed-in
 * administrator reads the same screens, one or all of them, and never reports. For the rest
 * today's checks still decide, and warning mode reads it to say what the screen would lose.
 *
 * Until the rules are enforced nobody at home is refused for who they are. This is the one place that says who is at
 * home (`req.openAtHome`): a caller on the house network, or a page whose own paired key proves it. A route asks this
 * and has no such check of its own. __docs/reference/iam/warning-mode.md
 * __docs/reference/iam/shared-screens.md
 */
export function createPairAhead({ dataService, householdId, clock, logger, roles = {}, sealWith = null,
  fromHome = () => false, isDeclaredScreen = () => false }) {
  const approved = new WeakSet();
  const registry = new ServiceCredentialRegistry({
    repository: new YamlServiceCredentialStore({ dataService, householdIds: () => [householdId], logger }),
    secrets: new NodeServiceCredentialSecrets({ sealWith }), now: clock, logger,
    runManagementAuthorized({ ctx }, effect) {
      if (!approved.has(ctx)) throw new AuthorizationError('Pairing needs a signed-in administrator', { code: 'forbidden' });
      return effect();
    },
  });

  /** The paired screen whose browser sent this request, read again on every call. Null for anybody else. */
  async function browsersScreen(req) {
    const here = 'https://' + req.get('Host')?.toLowerCase();
    const origin = req.get('Origin');
    const cookies = (req.get('Cookie') ?? '').split(';').map(part => part.trim()).filter(part => part.startsWith(COOKIE));
    if (!req.secure || req.user || req.authIdentity || req.householdId !== householdId || cookies.length !== 1
        || (origin === undefined ? !['GET', 'HEAD'].includes(req.method) : origin !== here)
        || ['cross-site', 'same-site'].includes(req.get('Sec-Fetch-Site'))) return null;
    const screen = await registry.verifyStation(cookies[0].slice(COOKIE.length), householdId);
    if (screen?.kind !== 'device' || screen.householdId !== householdId) return null;
    // A page that says it is another screen is not believed about either.
    return req.deviceIdSource === 'header' && req.deviceId?.startsWith('fleet:') && req.deviceId !== 'fleet:' + screen.id
      ? null : screen;
  }

  /** The same, for a page that also goes by the screen's name or by none. An app page in that browser may go by its own. */
  async function pagesScreen(req) {
    const screen = await browsersScreen(req);
    return screen && req.deviceIdSource === 'header' && req.deviceId !== 'fleet:' + screen.id ? null : screen;
  }

  const crossSite = req => ['cross-site', 'same-site'].includes(req.get('Sec-Fetch-Site'));

  /** A caller on the house network, or a page that a paired screen's key proves whichever way it came in. */
  async function openAtHome(req) {
    if (req.householdId !== householdId || crossSite(req)) return false;
    return fromHome(req) || Boolean(await browsersScreen(req));
  }

  /** The screen a page says it is, when it is at home and the household has one of that name. It has every area. */
  function namedScreen(req) {
    if (!req.openAtHome || req.deviceIdSource !== 'header' || !req.deviceId?.startsWith('fleet:')) return null;
    const id = req.deviceId.slice('fleet:'.length);
    return isDeclaredScreen(id, householdId) === true ? { kind: 'device', id, householdId, named: true } : null;
  }

  /** The screen this page is on: by its pairing, or at home by its name. */
  const screenOf = async req => await pagesScreen(req) ?? namedScreen(req);

  // What today's gate asks before any command to a device, so an activity offers its actions to nobody it would refuse.
  const usesDevices = req => expandRolesToApps(req.roles ?? [], roles).some(app => app === '*' || app === 'device');

  /** The house network gives roles too, so only the roles of the sign-in count. */
  const administers = ({ user, householdId: home }) => Boolean(home === householdId && user?.sub && user.sid
    && expandRolesToApps(user.roles ?? [], roles).some(app => app === '*' || app === 'admin'));

  /** Who may read what is on every screen, lesson results included: administrators, until a household policy says more. */
  const person = req => Boolean(administers(req) && !req.screen && (!req.user.hid || req.user.hid === householdId) && usesDevices(req)
    && !crossSite(req));

  const reader = req => ({ policyRevision: 0, fullQueue: true, canControl: () => usesDevices(req),
    canView: (_entry, definition) => definition.privacy === 'household', canViewItem: () => true });

  return {
    registry, pagesScreen, screenOf,
    /** Says once for each request whether the caller is at home. Goes after the sign-in is read and before any check. */
    home: () => markHttpMiddleware((req, _res, next) => {
      req.rewardReader = async (path, subjects, context) => {
        if (crossSite(req) || (req.user?.hid && req.user.hid !== householdId)) return null;
        const pairedPage = (req.get('Cookie') ?? '').split(';').some(c => c.trim().startsWith(COOKIE));
        if (!pairedPage && req.openAtHome) return { home: true };
        if (administers(req) && !req.screen) return { actor: req.user.sub };
        const identity = req.authIdentity;
        if (!req.screen && identity?.session && identity.householdId === householdId && identity.membership?.storageKey) {
          return { actor: identity.actor.id, self: identity.membership.storageKey };
        }
        const station = await pagesScreen(req);
        // A pairing takes nothing away: what the screen's areas do not cover it reads as any other page at home.
        // Its valid key proves it is at home whichever way it came in; with an old one only the house network does.
        const otherwise = req.openAtHome ? { home: true } : null;
        if (!station || !['/earnings/rewards', '/economy/events'].includes(path)) return otherwise;
        const rows = sharedScreenMatches({ method: req.method, path, screenId: station.id,
          grants: station.grants, inputs: [req.query], isPerson: id => subjects.includes(id) });
        const areas = rows.filter(row => row.rewardStandings).map(row => row.area === 'emulator' ? 'arcade' : row.area);
        const covered = [context, req.query?.context, req.query?.area].every(area => area == null || areas.includes(area));
        if (otherwise && !covered) return otherwise;
        return areas.length ? { screen: station.id, areas } : otherwise;
      };
      openAtHome(req).then(open => { req.openAtHome = open; next(); }, next);
    }),
    /** The same answer for a live connection being opened. It passes no middleware, so nobody has set `req.openAtHome`. */
    homeSocket: ({ headers, socket }) => openAtHome({ headers, socket, householdId, method: 'GET',
      secure: headers['x-forwarded-proto'] === 'https' || socket?.encrypted === true, get: name => headers[name.toLowerCase()] }),
    /**
     * What the installed dispatcher gives the activity routes once the rules are enforced. Until then there is no
     * household policy to ask: anybody at home reads what the household may see, and a screen reports for itself.
     */
    activities: () => markHttpMiddleware((req, _res, next) => {
      req.activityAccess = async (deviceId) => {
        if (req.method === 'GET' && (person(req) || req.openAtHome)) {
          return deviceId === undefined || req.activityRollout?.canPublish(householdId, deviceId) ? reader(req) : null;
        }
        const screen = await screenOf(req);
        if (!screen || !req.activityRollout?.canPublish(householdId, deviceId)) return null;
        if (req.method === 'POST') {
          return screen.id === deviceId ? { deviceId, connectionId: JSON.stringify(screen.named ? [householdId, deviceId, 'named']
            : [householdId, deviceId, screen.credentialId, screen.version, screen.bindingRevision]) } : null;
        }
        if (req.method !== 'GET' || !req.activityRollout.canRead(householdId, screen.id)) return null;
        return reader(req);
      };
      bindMeetingAccess(req, { principalId: JSON.stringify([householdId, 'home']),
        authorize: async () => req.openAtHome === true || person(req) });
      // What the answer is when the one above is no. At home a device that reports nothing is not there (404), which is no
      // refusal. Nobody signed in and no pairing: a phone somebody owns signs its owner in again after a 401, never after a 403.
      req.activityAccess.refusal = deviceId => {
        if (req.openAtHome && deviceId !== undefined && !req.activityRollout?.canPublish(householdId, deviceId)) return 404;
        return !req.user && !req.authIdentity && !req.get('Authorization') && !(req.get('Cookie') ?? '').includes(COOKIE)
          && req.method === 'GET' ? 401 : 403;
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
