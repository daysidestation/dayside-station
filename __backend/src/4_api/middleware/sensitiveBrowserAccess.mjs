import { routePathWithin } from '#system/http/routePath.mjs';
import { admitScopedApplication, resolveRouteApp } from './permissionGate.mjs';
import { Router } from 'express';
import { accessErrorStatus } from '../utils/accessErrorStatus.mjs';

/** Apply live grants before handing sensitive requests to the existing app routers. */
export function sensitiveBrowserAccess({ scopedAuth, browserCutover, appRoutes = {} }) {
  const router = Router();
  const admin = browserCutover.surface('admin');
  const finance = browserCutover.surface('finance-household');
  const guard = (surface, action) => async (req, res, next) => {
    if (!surface.enabledFor(req)) return next();
    res.set('Cache-Control', 'private, no-store');
    const identity = req.authIdentity;
    if (!identity?.session || identity.actor?.kind !== 'account') return res.status(401).json({ code: 'unauthenticated' });
    if (req.householdId !== identity.householdId || !scopedAuth.routes.enabledFor(req)) {
      return res.status(403).json({ code: 'forbidden' });
    }
    try {
      const current = surface.captureAvailability(req.householdId);
      const id = action === 'admin.enter' ? 'admin' : 'finance';
      return await scopedAuth.accessService.runAuthorized({
        ctx: { ...identity, surface: 'browser' }, action,
        resource: { type: 'app', id, householdId: req.householdId },
      }, () => {
        current();
        if (!scopedAuth.routes.isCurrent(identity)) return res.status(401).json({ code: 'unauthenticated' });
        admitScopedApplication(req, id);
        return next();
      });
    } catch (error) {
      const status = accessErrorStatus(error) ?? error.status;
      if (!status || res.headersSent) return next(error);
      return res.status(status).json({ code: error.code });
    }
  };
  const adminGuard = guard(admin, 'admin.enter');
  const adminPrefixes = ['/admin', '/pressure-mats', '/home-assistant/admin'];
  const sensitiveApps = { admin: appRoutes.admin ?? [], finance: appRoutes.finance ?? [] };
  router.use((req, res, next) => {
    const app = resolveRouteApp(req.path, sensitiveApps);
    if (app === 'admin' || adminPrefixes.some(prefix => routePathWithin(req.path, prefix))) {
      return adminGuard(req, res, next);
    }
    return next();
  });
  for (const { channel, surfaceId, action, operation } of scopedAuth.catalog.surfaces()) {
    if (channel !== 'http' || surfaceId !== 'finance-household') continue;
    const [method, path] = operation.split(' ');
    router[method.toLowerCase()](path, guard(finance, action), (_req, _res, next) => next('router'));
  }
  // An alias without a registered finance action has no safe grant to apply.
  router.use((req, res, next) => {
    const financial = routePathWithin(req.path, '/finance') || routePathWithin(req.path, '/cost')
      || resolveRouteApp(req.path, sensitiveApps) === 'finance';
    if (financial && finance.enabledFor(req)) return res.status(503).json({ code: 'access_surface_unavailable' });
    return next();
  });
  return router;
}
