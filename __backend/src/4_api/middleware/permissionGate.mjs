// __backend/src/4_api/middleware/permissionGate.mjs
import { routePathWithin, canonicalRoutePath } from '#system/http/routePath.mjs';

// The scoped guard has already decided this one application request from
// live grants. Its decision cannot authorize another app or a later request.
const scopedAdmissions = new WeakMap();

export function admitScopedApplication(req, app) {
  scopedAdmissions.set(req, { app, method: req.method, url: req.originalUrl, identity: req.authIdentity });
}

export function expandRolesToApps(userRoles, roleDefinitions) {
  const apps = new Set();
  for (const role of userRoles) {
    const def = roleDefinitions[role];
    if (!def) continue;
    for (const app of def.apps) {
      apps.add(app);
    }
  }
  return [...apps];
}

export function resolveRouteApp(routePath, appRoutes) {
  // Compared canonically: Express routes `/ADMIN/x` to the `/admin` router, so
  // a case-sensitive match left the route unmapped, i.e. unrestricted.
  for (const [app, patterns] of Object.entries(appRoutes)) {
    for (const pattern of patterns) {
      // 'admin/*' covers 'admin' and everything below it
      const prefix = `/${String(pattern).replace(/\/\*$/, '')}`;
      if (routePathWithin(routePath, prefix)) {
        return app;
      }
    }
  }
  return null;
}

const BEARER = /^Bearer\s+\S+$/i;
const FLEET_DEVICE = /^fleet:[A-Za-z0-9._-]{1,96}$/;

/**
 * Whether `method path` is one of the device-credential routes: written as
 * `"<METHOD> <path>"`, the path relative to /api/v1, a `*` segment standing for
 * exactly one segment (`GET location/*\/timeline`). Compared canonically, as
 * the app routes are.
 */
export function isDeviceRoute(method, routePath, deviceRoutes = []) {
  const want = String(method ?? '').toUpperCase();
  const segments = canonicalRoutePath(routePath).split('/');
  return deviceRoutes.some((entry) => {
    const [routeMethod, pattern] = String(entry).trim().split(/\s+/);
    if (!pattern || routeMethod.toUpperCase() !== want) return false;
    const expected = canonicalRoutePath(pattern).split('/');
    return expected.length === segments.length
      && expected.every((segment, i) => segment === '*' ? segments[i] !== '' : segment === segments[i]);
  });
}

/** A request that names a fleet device and carries a bearer credential. */
function carriesDeviceCredential(req) {
  const device = req.get?.('x-dayside-device') ?? req.headers?.['x-dayside-device'];
  const authorization = req.get?.('authorization') ?? req.headers?.authorization;
  return typeof device === 'string' && FLEET_DEVICE.test(device.trim())
    && typeof authorization === 'string' && BEARER.test(authorization.trim());
}

/**
 * @param {Object} options
 * @param {Object} options.roles - role id to {apps}
 * @param {Object} options.appRoutes - app id to route patterns
 * @param {string[]} [options.deviceRoutes] - routes whose router checks a device's own
 *   credential (a phone's device token, its user binding) before it reads the body.
 *   A request to one of them that names a fleet device and carries a bearer token is
 *   passed to that router, whatever roles the network gave it, so a phone off the
 *   house network is answered by the router's device check (401 for a wrong token,
 *   403 for a device not bound) rather than by this gate. Without both headers the
 *   gate applies as for any route.
 * @param {Object} [options.logger]
 */
export function permissionGate({ roles, appRoutes, deviceRoutes = [], requireAdmission = false, inheritedAdmission, logger }) {
  return (req, res, next) => {
    const app = resolveRouteApp(req.path, appRoutes);

    const admitted = scopedAdmissions.get(req);
    scopedAdmissions.delete(req);
    if (admitted && admitted.app === app && admitted.method === req.method
        && admitted.url === req.originalUrl && admitted.identity === req.authIdentity) return next();

    // Unmapped routes are unrestricted
    if (!app) return next();

    // The router checks this caller's device credential itself.
    if (deviceRoutes.length && isDeviceRoute(req.method, req.path, deviceRoutes) && carriesDeviceCredential(req)) {
      return next();
    }

    // A migrated installation has no legacy role fallback for mapped applications.
    if (requireAdmission && inheritedAdmission) return inheritedAdmission(req, res, next);
    if (requireAdmission) return res.status(503).json({ code: 'access_surface_unavailable' });

    const userApps = expandRolesToApps(req.roles || [], roles);

    // Record only an actual legacy role decision, never an unmapped or device bypass.
    if (userApps.includes('*') || userApps.includes(app)) {
      req.legacyAppAdmission = { app, householdId: req.householdId };
      return next();
    }

    // Denied — 401 if no user identity, 403 if authenticated but insufficient
    const status = req.user ? 403 : 401;
    const detail = {
      status,
      path: req.path,
      app,
      userRoles: req.roles || [],
      allowedApps: userApps,
      userId: req.user?.id || null,
      ip: req.ip
    };
    if (logger) {
      logger.warn('permission_denied', detail);
    }
    if (status === 401) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    return res.status(403).json({ error: 'Insufficient permissions' });
  };
}
