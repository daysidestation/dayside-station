import { admitScopedApplication } from './permissionGate.mjs';
import { Router } from 'express';
import { accessErrorStatus } from '../utils/accessErrorStatus.mjs';

/** Apply live grants before handing sensitive requests to the existing app routers. */
export function sensitiveBrowserAccess({ scopedAuth, browserCutover }) {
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
  router.use(['/admin', '/pressure-mats', '/home-assistant/admin'], guard(admin, 'admin.enter'));
  for (const { channel, surfaceId, action, operation } of scopedAuth.catalog.surfaces()) {
    if (channel !== 'http' || surfaceId !== 'finance-household') continue;
    const [method, path] = operation.split(' ');
    router[method.toLowerCase()](path, guard(finance, action), (_req, _res, next) => next('router'));
  }
  router.use(['/finance', '/cost'], (req, res, next) => finance.enabledFor(req)
    ? res.status(503).json({ code: 'access_surface_unavailable' }) : next());
  return router;
}
