import { canonicalRoutePath, routePathWithin } from '#system/http/routePath.mjs';
import { arrivesFromHome } from '#system/http/homeArrival.mjs';
import { markHttpMiddleware } from '#system/http/terminalHttpMount.mjs';
import { admitScopedApplication, resolveRouteApp } from './permissionGate.mjs';
import { accessErrorStatus } from '../utils/accessErrorStatus.mjs';

// The live policy's decision, for a router that also serves the older mode.
const allowed = new WeakMap();
export const liveActionAllowed = (req, action) => allowed.get(req) === action;

// What a household screen may read without a sign-in, when devices.yml grants it
// to that screen (`screen_reads`). Exact GET routes only: a screen's name is a
// header any device on the house network can send, so list nothing here that
// would matter if a guest saw it. From outside the name counts for nothing
// (`fromHome`): there only a sign-in opens the route.
const SCREEN_READS = { '/finance/data/daytoday': 'finance.daytoday' };

export function liveBrowserAccess({ policy, appRoutes = {}, screenMayRead = () => false,
  fromHome = req => arrivesFromHome(req), instruct = false, logger, watchBrowserEntry }) {
  const apps = { admin: appRoutes.admin ?? [], finance: appRoutes.finance ?? [] };
  function actionFor(req) {
    const path = canonicalRoutePath(req.path);
    if (routePathWithin(path, '/auth/sessions')) return 'access.sessions.manage';
    if (req.method === 'POST' && path === '/auth/invite') return 'access.invite.manage';
    if (routePathWithin(path, '/instruct')) return 'instruct.enter';
    const app = resolveRouteApp(path, apps);
    if (app === 'admin' || ['/admin', '/pressure-mats', '/home-assistant/admin', '/automotive'].some(prefix => routePathWithin(path, prefix))) return 'admin.enter';
    if (app === 'finance' || routePathWithin(path, '/finance') || routePathWithin(path, '/cost')) return 'finance.enter';
    return null;
  }
  // The router serves each operation, including /auth/context. This check
  // either prepares the request and continues or refuses it.
  return markHttpMiddleware(async (req, res, next) => {
    const action = actionFor(req);
    const context = canonicalRoutePath(req.path) === '/auth/context';
    if (!action && !context) return next();
    const stop = !context && (action === 'admin.enter' || action === 'finance.enter') ? watchBrowserEntry?.(res) : null;
    const handoff = () => { stop?.(); return next(); };
    try {
      if (!policy.enabled()) return handoff();
      res.set('Cache-Control', 'private, no-store');
      if (context) {
        const apps = [];
        if (req.user) {
          for (const app of ['admin', 'finance']) {
            try {
              await policy.run({ action: app + '.enter', user: req.user, householdId: req.householdId }, () => apps.push(app));
            } catch (error) {
              if (error.code === 'unauthenticated') break;
              if (error.code !== 'forbidden') throw error;
            }
          }
        }
        // Instruct asks for the proof Admin does, and only while it answers this sign-in.
        if (instruct && apps.includes('admin')) apps.push('instruct');
        req.browserAccess = { signedIn: Boolean(req.user?.sid), apps };
        return next();
      }
      const path = canonicalRoutePath(req.path);
      const grant = req.method === 'GET' && Object.hasOwn(SCREEN_READS, path) ? SCREEN_READS[path] : null;
      if (grant && req.screen && !req.user && fromHome(req) && screenMayRead(req.screen.id, req.householdId, grant) === true) {
        if (req.query.household !== undefined && req.query.household !== req.householdId) {
          return res.status(403).json({ code: 'forbidden' });
        }
        req.financeHouseholdId = req.householdId;
        admitScopedApplication(req, resolveRouteApp(req.path, appRoutes));
        return handoff();
      }
      const entry = action === 'instruct.enter' ? 'admin.enter' : action;
      await policy.run({ action: entry, user: req.user, householdId: req.householdId }, () => {
        allowed.set(req, action);
        if (action === 'instruct.enter') req.authIdentity = policy.identify(req.user, req.householdId);
        if (action === 'finance.enter') {
          if ([req.query.household, req.body?.household].some(id => id !== undefined && id !== req.householdId)) {
            return res.status(403).json({ code: 'forbidden' });
          }
          req.financeHouseholdId = req.householdId;
        }
        return handoff();
      });
    } catch (error) {
      if (res.headersSent) return next(error);
      const status = accessErrorStatus(error) ?? 503;
      if (status === 503) logger?.error?.('access.live.unavailable', { action });
      return res.status(status).json({ code: status === 503 ? 'policy_adapter_unavailable' : error.code });
    }
  });
}
