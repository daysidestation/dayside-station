import { accessErrorStatus } from '../utils/accessErrorStatus.mjs';

const closed = res => res.status(503).json({ code: 'access_surface_unavailable' });

export function createAccessGuard({ catalog, accessService, resolveContext, modeFor, logger }) {
  function forSurface(selector, resolveResource, effect = null) {
    const operation = catalog.surface(selector);
    if (!operation || typeof resolveResource !== 'function') return (_req, res) => closed(res);
    const descriptor = catalog.action(operation.action);
    return async (req, res, next) => {
      const mode = modeFor({ req, operation });
      if (mode !== 'enforce' && mode !== 'observe') return closed(res);
      if (mode === 'enforce' && operation.channel === 'http' && !operation.operation.startsWith(`${req.method} `)) {
        return closed(res);
      }

      try {
        const ctx = await resolveContext(req, descriptor, operation);
        const resource = await resolveResource(req, ctx);
        if (mode === 'observe') {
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
        if (operation.kind === 'data') {
          req.accessData = await accessService.resolveDataContext(ctx, operation.action, resource, operation.projectionId);
          return next();
        }
        if (!effect) return closed(res);
        const operationId = await operation.operationIdFor?.(req, ctx);
        return await accessService.runAuthorized({ ctx, resource, action: operation.action, operationId }, accessed => (
          effect(req, res, accessed)
        ));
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
  }

  function requireAction(action, resolveResource, { channel = 'http', surfaceId, operation, effect } = {}) {
    const selector = { channel, surfaceId, operation };
    if (catalog.surface(selector)?.action !== action) return (_req, res) => closed(res);
    return forSurface(selector, resolveResource, effect);
  }

  return { requireAction, forSurface };
}
