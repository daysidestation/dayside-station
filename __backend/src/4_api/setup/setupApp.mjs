import express from 'express';
import { crossSiteGuard } from '#system/http/middleware/crossSiteGuard.mjs';
import { sendInternalError } from '#api/utils/internalError.mjs';
import { createFrontendStaticRouter, frameAncestorsPolicy } from '#api/middleware/platformHttp.mjs';

const STATUS = Object.freeze({
  invalid_input: 400, invalid_password: 400, adult_required: 400,
  invalid_code: 403, expired_code: 403, no_live_code: 403, setup_complete: 403, store_unreadable: 503,
});

/**
 * The whole server while the data folder is empty: the setup page, its status
 * and one write that needs the one-time code. No household services run.
 * `/` and the health paths answer 503, so a server whose data drive is missing
 * is reported as down rather than healthy.
 */
export function createSetupApp({ setup, frontendPath, onCreated, logger = console }) {
  const app = express();
  let created = false;
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' });
    next();
  });
  app.use(crossSiteGuard({ logger }));
  app.get(['/healthz', '/api/v1/ping', '/api/v1/health/live'], (_req, res) => res.status(503).json({ ok: false, mode: 'setup' }));
  app.get('/api/v1/auth/setup-status', (_req, res) => res.json({ needsSetup: true, newHousehold: true }));
  app.get('/api/v1/auth/context', (_req, res) => res.json({ needsSetup: true, newHousehold: true, setupAdmin: null, householdName: null }));
  app.post('/api/v1/auth/setup', express.json({ limit: '16kb' }), async (req, res, next) => {
    if (created) return res.status(403).json({ code: 'setup_complete', error: 'This station is already set up' });
    try {
      const { username } = await setup.create(req.body);
      created = true;
      // The household is saved. Start it even if this browser has gone away.
      let started = false;
      const start = () => { if (!started) { started = true; onCreated(); } };
      res.once('close', start);
      if (res.destroyed) return start();
      return res.set('Connection', 'close').status(201).json({ username });
    } catch (error) {
      if (!STATUS[error.code]) return next(error);
      return res.status(STATUS[error.code]).json({ code: error.code, error: error.message, field: error.context?.field });
    }
  });
  app.use('/api', (_req, res) => res.status(503).json({ code: 'setup_required', error: 'This station is not set up yet' }));
  app.get('/', (_req, res, next) => { res.status(503); next(); });
  app.use(createFrontendStaticRouter({ frontendPath, frameAncestors: frameAncestorsPolicy() }));
  app.use((error, _req, res, _next) => {
    if (res.headersSent) return res.destroy();
    if (error.status === 400 || error.status === 413) return res.status(error.status).json({ code: 'invalid_input', error: 'The request could not be read' });
    logger.error?.('[Setup] The household could not be created:', error.message);
    return sendInternalError(res, { code: 'setup_failed', error: 'The household could not be saved. Check the data folder, then try again.' });
  });
  return app;
}
