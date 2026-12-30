import { routerHandoff } from '#system/http/routerHandoff.mjs';
import { admittedStationRequest } from './screenIdentityResolver.mjs';
import { personalAccess } from './personalAccess.mjs';
import { bindAuthorizedSurface } from './accessGuard.mjs';
import { routePathWithin } from '#system/http/routePath.mjs';
import { admitScopedApplication, resolveRouteApp } from './permissionGate.mjs';
import { Router } from 'express';
import { accessErrorStatus } from '../utils/accessErrorStatus.mjs';

// The binding and the request receipt belong to the actual installed guard.
const financeBindings = new WeakMap();
const financeAdmissions = new WeakMap();

export const financeHandoffBinding = handler => financeBindings.get(handler);

export function financeHandoffAdmitted(req, handler, binding) {
  const admitted = financeAdmissions.get(req);
  financeAdmissions.delete(req);
  return Boolean(admitted) && admitted.handler === handler && admitted.binding === binding
    && admitted.method === req.method && admitted.url === req.originalUrl
    && admitted.identity === req.authIdentity && admitted.householdId === req.householdId;
}

const adminPrefixes = ['/admin', '/pressure-mats', '/home-assistant/admin'];
/** Whether a path is inside the administration area, by its own name or a configured one. */
export const isAdminPath = (path, appRoutes = {}) => adminPrefixes.some(prefix => routePathWithin(path, prefix))
  || resolveRouteApp(path, { admin: appRoutes.admin ?? [], finance: appRoutes.finance ?? [] }) === 'admin';

/** Apply live grants before handing sensitive requests to the existing app routers. */
export function sensitiveBrowserAccess({ scopedAuth, browserCutover, appRoutes = {}, sessionCurrent = () => true, installationHousehold, watchBrowserEntry }) {
  const router = Router();
  // A fixed station operation can share a prefix with a configured admin alias.
  router.use((req, res, next) => admittedStationRequest(req) ? next('router') : next());
  router.use(personalAccess({ scopedAuth, sessionCurrent, appRoutes }));
  const admin = browserCutover.surface('admin');
  const finance = browserCutover.surface('finance-household');
  const guard = (surface, id, execute, entry) => {
    const handler = async (req, res, next) => {
      // Express otherwise invokes a GET guard for HEAD before the explicit HEAD guard.
      if (entry && !entry.operation.startsWith(req.method + ' ')) return next('route');
      const stop = watchBrowserEntry?.(res);
      const handoff = () => {
        stop?.();
        if (entry) financeAdmissions.set(req, { handler, binding: entry, method: req.method,
          url: req.originalUrl, identity: req.authIdentity, householdId: req.householdId });
        return next();
      };
      // A scoped household must never fall through to network roles on rollback.
      if (!surface.enabledFor(req) && !scopedAuth.routes.enabledFor(req)) return handoff();
      res.set('Cache-Control', 'private, no-store');
      const identity = req.authIdentity;
      if (!identity?.session || identity.actor?.kind !== 'account') return res.status(401).json({ code: 'unauthenticated' });
      if (req.householdId !== identity.householdId || !scopedAuth.routes.enabledFor(req)) {
        return res.status(403).json({ code: 'forbidden' });
      }
      try {
        const current = surface.captureAvailability(req.householdId);
        if ([req.query.household, req.query.householdId, req.body?.household, req.body?.householdId]
            .some(id => id !== undefined && id !== identity.householdId)) return res.status(403).json({ code: 'forbidden' });
        if (id === 'finance' && installationHousehold && identity.householdId !== installationHousehold) {
          // Provider adapters, metrics and cost stores are installation-bound.
          const { action, projectionId } = entry;
          if (projectionId?.startsWith('finance.cost.') || ['finance.metrics.read', 'finance.transaction.write',
            'finance.payroll.sync', 'finance.refresh', 'finance.categorize.apply'].includes(action)
            || (action === 'finance.accounts.read' && req.query.refresh === 'true')
            || (action === 'finance.transactions.read' && !req.query.budgetDate && (req.query.startDate || req.query.endDate))) {
            return res.status(403).json({ code: 'forbidden' });
          }
        }
        const admit = accessed => {
          if (accessed?.projectionId) req.accessData = accessed;
          if (id === 'finance') req.financeHouseholdId = identity.householdId;
          current();
          if (!scopedAuth.routes.isCurrent(identity)) return res.status(401).json({ code: 'unauthenticated' });
          admitScopedApplication(req, id);
          return handoff();
        };
        return await execute(req, res, admit);
      } catch (error) {
        const status = accessErrorStatus(error) ?? error.status;
        if (!status || res.headersSent) {
          stop?.();
          return next(error);
        }
        return res.status(status).json({ code: error.code });
      }
    };
    if (entry) financeBindings.set(handler, entry);
    return handler;
  };
  const authenticate = req => sessionCurrent(req.authIdentity) ? { ...req.authIdentity, surface: 'browser' } : null;
  const adminEntry = scopedAuth.catalog.surface({ channel: 'spa', surfaceId: 'admin', operation: '/admin/*' });
  const adminGuard = guard(admin, 'admin', bindAuthorizedSurface(scopedAuth, adminEntry, authenticate,
    req => ({ type: 'app', id: 'admin', householdId: req.householdId })));
  // Once every route is enforced, these answer to permissions of their own, which a role
  // may give to someone who is not an administrator. Until then only administrators enter.
  const ownPermission = path => Boolean(scopedAuth.inheritedAdmission)
    && ['/automotive', '/pressure-mats'].some(prefix => routePathWithin(path, prefix));
  const sensitiveApps = { admin: appRoutes.admin ?? [], finance: appRoutes.finance ?? [] };
  router.use((req, res, next) => {
    if (routePathWithin(req.path, '/automotive') && scopedAuth.routes.enabledFor(req)) {
      // Vehicle stores currently bind to the installation household at boot.
      if (req.householdId !== installationHousehold) {
        watchBrowserEntry?.(res);
        return res.sendStatus(403);
      }
      return ownPermission(req.path) ? next() : adminGuard(req, res, next);
    }
    // Fixed Finance mounts take precedence over configured aliases.
    if (routePathWithin(req.path, '/finance') || routePathWithin(req.path, '/cost')) return next();
    if (isAdminPath(req.path, appRoutes)) {
      // The older admin routers still capture the default household at boot.
      if (installationHousehold && scopedAuth.routes.enabledFor(req) && req.householdId !== installationHousehold
          && !routePathWithin(req.path, '/admin/access')) {
        watchBrowserEntry?.(res);
        return res.status(403).json({ code: 'forbidden' });
      }
      if (ownPermission(req.path)) return next();
      return adminGuard(req, res, next);
    }
    return next();
  });
  for (const entry of scopedAuth.catalog.surfaces()) {
    const { channel, surfaceId, operation } = entry;
    if (channel !== 'http' || surfaceId !== 'finance-household') continue;
    const [method, path] = operation.split(' ');
    // The catalog uses the mounted HTTP operation; this guard is mounted at /api/v1.
    if (!path.startsWith('/api/v1/')) continue;
    const execute = bindAuthorizedSurface(scopedAuth, entry,
      authenticate,
      req => ({ type: 'app', id: 'finance', householdId: req.householdId }));
    router[method.toLowerCase()](path.slice('/api/v1'.length), guard(finance, 'finance', execute, entry), routerHandoff);
  }
  // An alias without a registered finance action has no safe grant to apply.
  router.use((req, res, next) => {
    const financial = routePathWithin(req.path, '/finance') || routePathWithin(req.path, '/cost')
      || resolveRouteApp(req.path, sensitiveApps) === 'finance';
    if (financial && (finance.enabledFor(req) || scopedAuth.routes.enabledFor(req))) {
      watchBrowserEntry?.(res);
      return res.status(503).json({ code: 'access_surface_unavailable' });
    }
    return next();
  });
  return router;
}
