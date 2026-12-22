/**
 * Admin Integrations Router (thin HTTP shell)
 *
 * Views integration status by merging multiple config sources. All persistence +
 * rules (multi-file YAML merge, service-URL fallback chain, auth-presence checks,
 * environment resolution) live in IntegrationsQueryService
 * (#apps/admin/IntegrationsQueryService.mjs), injected from the composition root.
 * This router only extracts params, calls the service, and shapes the HTTP
 * response. Typed errors propagate to the P1.3 string error-middleware
 * (NotFoundError→404).
 *
 * Endpoints (all under /api/v1/admin/integrations):
 * - GET    /                 - List all integrations with status
 * - GET    /:provider        - Detail for a specific provider
 * - POST   /:provider/test   - Health check (explicit stub -> status 'untested')
 * - GET/PUT/DELETE /:provider/connection, POST /:provider/connection/test
 *                            - Connect Immich or Plex. The credential is write-only.
 */
import express from 'express';
import { SetupProblem } from '#shared-contracts/setupProblems.mjs';
import { asyncHandler, errorHandlerMiddleware } from '#system/http/middleware/index.mjs';

const CONNECTION_PATH = /^\/api\/v1\/admin\/integrations\/[^/]+\/connection(?:\/test)?\/?$/i;
const parseConnection = express.json({ limit: '8kb', inflate: false });

/** Goes before the general parser, whose errors can quote part of a credential. */
export function connectionBody(req, res, next) {
  if (req.method === 'GET' || !CONNECTION_PATH.test(req.path)) return next();
  res.set('Cache-Control', 'no-store');
  const refuse = () => res.status(400).json({ code: 'invalid_input', error: 'Send the connection settings as JSON.' });
  if (!req.is('application/json')) return refuse();
  return parseConnection(req, res, error => error ? refuse() : next());
}

/** `checkAuthority` runs again after the service answers, before anything is saved. */
function connectionAnswers({ checkAuthority, logger }) {
  if (!checkAuthority) throw new TypeError('Service connections require checkAuthority');
  const answer = (action, run) => async (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    const { provider } = req.params;
    const authorize = async () => {
      const { allowed, status = 403, code = 'forbidden' } = await checkAuthority(req);
      if (!allowed) throw new SetupProblem(status, code, 'Sign in as an administrator to continue.');
    };
    try {
      await authorize();
      const result = await run(provider, req.body ?? {}, authorize);
      if (action !== 'status') logger.info?.('admin.integrations.connection', { provider, action, status: result.status });
      return res.json(result);
    } catch (error) {
      if (!(error instanceof SetupProblem)) return next(error);
      const { status, code, field, message } = error;
      if (action !== 'status') logger.warn?.('admin.integrations.connection.refused', { provider, action, code });
      return res.status(status).json({ code, field, error: message });
    }
  };
  return answer;
}

/**
 * Create Admin Integrations Router
 *
 * @param {Object} config
 * @param {Object} config.integrationsQueryService - Injected IntegrationsQueryService (from the composition root)
 * @param {Object} [config.connections] - ServiceConnections (absent when the household is not in household/)
 * @param {Function} [config.checkAuthority] - Asks again whether the requester is an administrator
 * @param {Object} [config.logger=console] - Logger instance
 * @returns {express.Router}
 */
export function createAdminIntegrationsRouter(config) {
  const { integrationsQueryService: service, logger = console } = config;
  if (!service) {
    throw new Error('createAdminIntegrationsRouter requires an injected integrationsQueryService');
  }
  const router = express.Router();
  const { connections } = config;
  if (connections) {
    const answer = connectionAnswers({ ...config, logger });
    router.get('/:provider/connection', answer('status', provider => connections.status(provider)));
    router.post('/:provider/connection/test', answer('test', (provider, body) => connections.test(provider, body)));
    router.put('/:provider/connection', answer('connect', (provider, body, authorize) => connections.connect(provider, body, authorize)));
    router.delete('/:provider/connection', answer('disconnect', (provider, body) => connections.disconnect(provider, body)));
  }

  // GET / - List all integrations with status
  router.get('/', asyncHandler((req, res) => {
    res.json(service.listIntegrations());
  }));

  // GET /:provider - Detail for a specific provider
  router.get('/:provider', asyncHandler((req, res) => {
    res.json(service.getIntegration(req.params.provider));
  }));

  // POST /:provider/test - Explicit stub health check
  router.post('/:provider/test', asyncHandler((req, res) => {
    res.json(service.testProvider(req.params.provider));
  }));

  router.use(errorHandlerMiddleware({ shape: 'string' }));

  return router;
}

export default createAdminIntegrationsRouter;
