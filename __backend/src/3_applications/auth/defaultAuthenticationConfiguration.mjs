import { defaultBrowserSessions } from '#domains/access/services/BrowserSessionPolicy.mjs';

export function createDefaultAuthenticationConfiguration(jwtSecret) {
  return {
    browserSessions: { ...defaultBrowserSessions },
    roles: {
      sysadmin: { apps: ['*'] },
      admin: { apps: ['admin', 'finance', 'config', 'scheduler', 'devices', 'members', 'state-gates'] },
      parent: { apps: ['fitness', 'finance', 'lifelog', 'state-gates'] },
      member: { apps: ['fitness', 'lifelog', 'state-gates'] },
      kiosk: { apps: ['tv', 'office', 'content', 'display', 'play', 'queue', 'stream', 'canvas', 'device', 'fitness', 'finance', 'lifelog', 'state-gates'] },
    },
    network_access: {
      default: { revision: 1, lan: [], vpn: [], excludedPeers: [], views: [] },
    },
    app_routes: {
      admin: ['admin/*', 'pressure-mats/*'],
      finance: ['finance/*'],
      config: ['config/*'],
      scheduler: ['scheduling/*'],
      fitness: ['fitness/*'],
      lifelog: ['lifelog/*'],
      tv: ['list/*', 'play/*', 'queue/*', 'stream/*'],
      office: ['display/*', 'canvas/*'],
      content: ['content/*'],
      device: ['device/*'],
      'state-gates': ['state-gates/*', 'entitlements/*'],
    },
    jwt: {
      issuer: 'dayside-station',
      expiry: '10y',
      algorithm: 'HS256',
      secret: jwtSecret,
    },
  };
}

/**
 * Preserve authored authentication configuration while ensuring a built-in
 * capability's routes are never left unmapped (unmapped routes are public in
 * permissionGate) and the household roles can reach them. Existing households
 * pick this up before their YAML is next saved through the admin surface.
 */
function withCapabilityRoutes(configuration, { app, routes, roleIds = ['admin', 'parent', 'member', 'kiosk'] }) {
  const roles = Object.fromEntries(Object.entries(configuration.roles ?? {}).map(([id, definition]) => {
    const apps = [...new Set(definition.apps ?? [])];
    if (roleIds.includes(id)) apps.push(app);
    return [id, { ...definition, apps: [...new Set(apps)] }];
  }));
  return {
    ...configuration,
    roles,
    app_routes: {
      ...(configuration.app_routes ?? {}),
      [app]: routes,
    },
  };
}

/** State Gates and entitlement routes (see withCapabilityRoutes). */
export function withStateGatesAuthenticationConfiguration(configuration = {}) {
  return withCapabilityRoutes(configuration, { app: 'state-gates', routes: ['state-gates/*', 'entitlements/*'] });
}

/**
 * The location routes a phone calls with its own device credential. The
 * permission gate passes them to the location router when the request names a
 * fleet device and carries a bearer token (permissionGate `deviceRoutes`), so a
 * phone that reaches the house from outside its network is answered by the
 * router's device check rather than refused for having no household role.
 */
export const LOCATION_DEVICE_ROUTES = Object.freeze([
  'POST location/points',
  'GET location/places',
  'GET location/*/timeline',
]);

/**
 * Location routes (see withCapabilityRoutes). The location router still checks
 * every caller itself: a phone's device token and user binding, a browser's
 * own user, a parent or admin for place edits. Its phone routes are listed in
 * `device_routes` (LOCATION_DEVICE_ROUTES).
 */
export function withLocationAuthenticationConfiguration(configuration = {}) {
  const withRoutes = withCapabilityRoutes(configuration, { app: 'location', routes: ['location/*'] });
  return {
    ...withRoutes,
    device_routes: [...new Set([...(configuration.device_routes ?? []), ...LOCATION_DEVICE_ROUTES])],
  };
}

/**
 * The device-trust routes a phone calls with its own device credential (its inbox
 * token, X-Dayside-Device): ask an enrollment challenge, enroll a key, list its
 * keys. The router checks the token itself (see LOCATION_DEVICE_ROUTES).
 */
export const DEVICE_TRUST_DEVICE_ROUTES = Object.freeze([
  'POST device-trust/devices/*/challenges',
  'POST device-trust/devices/*/keys',
  'GET device-trust/devices/*/keys',
]);

/**
 * Device-trust routes (see withCapabilityRoutes): household admins only, since
 * confirming a key is what lets a device approve. The router checks the admin
 * role again for confirm and revoke, and a device's own token for its routes.
 */
export function withDeviceTrustAuthenticationConfiguration(configuration = {}) {
  const withRoutes = withCapabilityRoutes(configuration, { app: 'device-trust', routes: ['device-trust/*'], roleIds: ['admin'] });
  return {
    ...withRoutes,
    device_routes: [...new Set([...(withRoutes.device_routes ?? []), ...DEVICE_TRUST_DEVICE_ROUTES])],
  };
}

/**
 * Approvals routes (see withCapabilityRoutes). A kiosk raises a request and reads
 * its outcome; household members and parents read requests and grants. Decisions
 * never come through here: they are notification action presses, each checked
 * against a device-trust proof.
 */
export function withApprovalsAuthenticationConfiguration(configuration = {}) {
  return withCapabilityRoutes(configuration, { app: 'approvals', routes: ['approvals/*'] });
}

/**
 * Home Assistant bridge (see withCapabilityRoutes): only the admin sub-tree is
 * mapped, to household admins. The HA-facing routes (/home-assistant/pair,
 * manifest, state, stream, triggers/*) stay unmapped on purpose: Home
 * Assistant sends its pairing token and no fleet device header, so the gate's
 * `device_routes` exemption would never apply, and the HA router checks the
 * bearer itself (401 HA_TOKEN_INVALID).
 *
 * Unmapped means this gate does nothing for those paths: the HA router's
 * bearer check is the only control on them. Anyone adding to HA_PATHS (or any
 * non-admin route in homeAssistantRouter.mjs) must keep it behind
 * `requirePairing`; /pair alone is open, and it is rate limited and needs a
 * single-use code an admin created.
 */
export function withHomeAssistantBridgeAuthenticationConfiguration(configuration = {}) {
  return withCapabilityRoutes(configuration, { app: 'home-assistant', routes: ['home-assistant/admin/*'], roleIds: ['admin'] });
}
