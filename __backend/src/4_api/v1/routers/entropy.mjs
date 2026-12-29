import { sendInternalError } from '#api/utils/internalError.mjs';
/**
 * Entropy API Router
 *
 * Provides REST API for data freshness/staleness metrics.
 * High entropy = stale data, low entropy = fresh data.
 *
 * @module api/routers/entropy
 */

import express from 'express';
import { asyncHandler } from '#system/http/middleware/index.mjs';
import { presentEntropyItem, presentEntropyReport } from '../presenters/EntropyPresenter.mjs';

/**
 * Create Entropy API router
 *
 * @param {Object} config
 * @param {Object} config.entropyService - EntropyService instance
 * @param {Object} config.principalResolver - Default-user policy
 * @param {Object} [config.logger] - Logger instance
 * @returns {express.Router}
 */
export function createEntropyRouter(config) {
  const { entropyService, principalResolver, logger = console } = config;
  const router = express.Router();

  router.use((req, res, next) => {
    if (!req.scope && !req.householdBinding?.isolated) return next();
    if (!req.scope || req.scope.actingId !== req.householdId) return res.sendStatus(401);
    if (req.query.username !== undefined && req.query.username !== req.scope.personId) return res.sendStatus(404);
    const storage = config.personalStorage?.(req.scope);
    if (!storage) return res.sendStatus(404);
    res.locals.entropyStorage = storage;
    res.set('Cache-Control', 'private, no-cache');
    return next();
  });

  function send(res, value) {
    const storage = res.locals.entropyStorage;
    if (storage) res.set('ETag', storage.etag('entropy', value));
    res.json(value);
  }

  // ==========================================================================
  // Endpoints
  // ==========================================================================

  /**
   * GET /entropy
   * Get entropy report for all configured sources
   *
   * Response:
   * {
   *   items: EntropyItem[]
   * }
   */
  router.get(
    '/',
    asyncHandler(async (req, res) => {
      const username = res.locals.entropyStorage?.storageKey ?? req.user?.sub ?? principalResolver.resolve();

      logger.debug?.('entropy.report.request', { username });

      const report = await entropyService.getReport(username);

      logger.info?.('entropy.report.success', {
        username,
        itemCount: report.items.length,
        summary: report.summary,
      });

      send(res, { ...presentEntropyReport(report), username: req.scope?.personId ?? username });
    })
  );

  /**
   * GET /entropy/:source
   * Get entropy for a single source
   *
   * Response: EntropyItem or 404
   */
  router.get(
    '/:source',
    asyncHandler(async (req, res) => {
      const { source } = req.params;
      const username = res.locals.entropyStorage?.storageKey ?? req.user?.sub ?? principalResolver.resolve();

      logger.debug?.('entropy.source.request', { username, source });

      const item = await entropyService.getSourceEntropy(username, source);

      if (!item) {
        return res.status(404).json({
          error: 'Source not found',
          source,
        });
      }

      logger.info?.('entropy.source.success', {
        username,
        source,
        status: item.status,
      });

      send(res, presentEntropyItem(item));
    })
  );

  /**
   * GET /entropy/status
   * Entropy router status
   */
  router.get(
    '/status',
    asyncHandler(async (req, res) => {
      res.json({
        message: 'Entropy router is operational',
        timestamp: new Date().toISOString(),
        endpoints: [
          'GET / - Get entropy report for all sources',
          'GET /:source - Get entropy for specific source',
          'GET /status - This endpoint',
        ],
      });
    })
  );

  // ==========================================================================
  // Error Handler Middleware
  // ==========================================================================

  router.use((err, req, res, next) => {
    logger.error?.('entropy.router.error', {
      error: err.message,
      stack: err.stack,
      url: req.url,
      method: req.method,
    });
    sendInternalError(res, { error: err.message });
  });

  return router;
}

export default createEntropyRouter;
