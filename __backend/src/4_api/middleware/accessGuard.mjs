import { accessErrorStatus } from '../utils/accessErrorStatus.mjs';

// Only the guard factory can associate a handler with its captured registration.
const routeGuards = new WeakMap();

export function httpRouteGuardBinding(handler) {
  return routeGuards.get(handler);
}

const closed = res => res.status(503).json({ code: 'access_surface_unavailable' });

export function bindAuthorizedSurface({ catalog, authorization }, operation, resolveContext, resolveResource) {
  const descriptor = catalog.action(operation.action);
  const ports = {
    authenticate: req => resolveContext(req, descriptor, operation),
    loaders: { [operation.projectionId ?? operation.effectTarget]: resolveResource },
  };
  const coordinator = authorization(ports);
  return async (req, res, effect) => {
    const decision = await coordinator.runAuthorized({ actor: req, operation, resourceId: req }, effect);
    if (decision.effect === 'allow') return decision.result;
    if (decision.effect === 'unavailable') return closed(res);
    const code = decision.effect === 'challenge' ? 'approval_required' : decision.reason;
    const status = accessErrorStatus({ code });
    return res.status(status ?? 403).json({ code: status ? code : 'forbidden' });
  };
}

export function createAccessGuard({ catalog, accessService, authorization, resolveContext, modeFor, logger }) {
  function forSurface(selector, resolveResource, effect = null) {
    const operation = catalog.surface(selector);
    if (!operation || typeof resolveResource !== 'function') return (_req, res) => closed(res);
    const descriptor = catalog.action(operation.action);
    const execute = bindAuthorizedSurface({ catalog, authorization }, operation, resolveContext, resolveResource);
    const handler = async (req, res, next) => {
      const mode = modeFor({ req, operation });
      if (catalog.registeredDispatchSurface?.(operation) && mode !== 'enforce') return closed(res);
      if (mode !== 'enforce' && mode !== 'observe') return closed(res);
      if (mode === 'enforce' && operation.channel === 'http' && !operation.operation.startsWith(`${req.method} `)) {
        return closed(res);
      }

      try {
        if (mode === 'observe') {
          const ctx = await resolveContext(req, descriptor, operation);
          const resource = await resolveResource(req, ctx);
          const decision = await accessService.authorize(ctx, operation.action, resource);
          res.once('finish', () => {
            const status = res.statusCode;
            if ((status < 400) !== (decision.effect === 'allow')) {
              logger?.info?.('access.observation.mismatch', {
                householdId: ctx.householdId, surface: operation.surfaceId, action: operation.action,
                effect: decision.effect, reason: decision.reason, currentStatus: status,
              });
            }
          });
          return next();
        }
        if (operation.kind === 'command' && !effect) return closed(res);
        return await execute(req, res, accessed => {
          if (operation.kind === 'command') return effect(req, res, accessed);
          req.accessData = accessed;
          return next();
        });
      } catch (error) {
        if (mode === 'observe') {
          logger?.warn?.('access.observation.failed', { surface: operation.surfaceId, action: operation.action });
          return next();
        }
        const status = accessErrorStatus(error);
        if (!status || res.headersSent) return next(error);
        return res.status(status).json({ code: error.code ?? 'foreign_resource' });
      }
    };
    if (operation.channel === 'http' && (operation.kind === 'data' || effect)) routeGuards.set(handler, operation);
    return handler;
  }

  function requireAction(action, resolveResource, { channel = 'http', surfaceId, operation, effect } = {}) {
    const selector = { channel, surfaceId, operation };
    if (catalog.surface(selector)?.action !== action) return (_req, res) => closed(res);
    return forSurface(selector, resolveResource, effect);
  }

  return { requireAction, forSurface };
}
