import { admittedSharedRead, currentStationRequest, networkViewAllowed } from '../../middleware/screenIdentityResolver.mjs';
import { builtInScreen } from '../../../../../__capabilities/screen-host/server/application/builtInScreens.mjs';
import { sendInternalError } from '#api/utils/internalError.mjs';
/**
 * Screens API Router
 * Serves screen configurations from YAML files
 *
 * @module api/v1/routers/screens
 */
import express from 'express';
import { asyncHandler } from '#system/http/middleware/index.mjs';

function staticLayout(node, depth = 0) {
  if (depth > 20 || !node || typeof node !== 'object') return false;
  if (Array.isArray(node)) return node.every(child => staticLayout(child, depth + 1));
  if (Object.keys(node).some(key => !['widget', 'direction', 'children', 'grow', 'shrink'].includes(key))) return false;
  if ([node.grow, node.shrink].some(value => value !== undefined && (!Number.isFinite(value) || value < 0))) return false;
  if ('widget' in node) return node.widget === 'clock' && !('children' in node) && !('direction' in node);
  return ['row', 'column'].includes(node.direction) && Array.isArray(node.children)
    && node.children.every(child => staticLayout(child, depth + 1));
}

export function projectNetworkView(args) {
  const { screen, screenId } = args;
  if (!networkViewAllowed(args) || !staticLayout(screen?.layout)) return null;
  const { layout, resolution, theme } = screen;
  if (resolution !== undefined && (!resolution || Object.keys(resolution).length !== 2
    || ![resolution.width, resolution.height].every(v => Number.isSafeInteger(v) && v > 0 && v <= 16384))) return null;
  if (theme !== undefined && (!theme || Array.isArray(theme) || typeof theme !== 'object' || Object.entries(theme).some(([k,v]) =>
    !['screen-bg','panel-bg','font-color','accent-color'].includes(k) || typeof v !== 'string' || !/^#(?:[a-f0-9]{3}|[a-f0-9]{6})$/i.test(v)))) return null;
  return { screen: screenId, layout, resolution, theme, networkView: true };
}

/**
 * Create Screens API router
 *
 * @param {Object} config
 * @param {Object} config.screensQueryService - Injected application query service
 * @param {Object} [config.logger] - Logger instance
 * @returns {express.Router}
 */
export function createScreensRouter(config = {}) {
  const {
    screensQueryService,
    logger = console,
  } = config;
  if (!screensQueryService) {
    throw new Error('createScreensRouter requires screensQueryService');
  }
  const router = express.Router();

  router.get('/:stationId/apps/:appId', (req, res) => {
    const view = screensQueryService.roomView({ ...req.params, householdId: req.householdId }, req.screen);
    if (!view) return res.sendStatus(403);
    return res.json(view);
  });

  /**
   * GET /screens
   * List available screens
   */
  router.get(
    '/',
    asyncHandler(async (req, res) => {
      res.json(await screensQueryService.listScreens());
    })
  );

  /**
   * GET /screens/:screenId
   * Get screen configuration by ID
   */
  router.get(
    '/:screenId',
    asyncHandler(async (req, res) => {
      const { screenId } = req.params;

      // Validate screenId contains only safe characters (prevent path traversal)
      if (!/^[a-zA-Z0-9_-]+$/.test(screenId)) {
        logger.warn?.('screens.get.invalid_id', { screenId });
        return res.status(400).json({
          error: 'Invalid screen ID',
          message: 'Screen ID must contain only letters, numbers, hyphens, and underscores'
        });
      }

      res.set('Cache-Control', 'private, no-store');
      const args = () => ({ network: req.network, householdId: req.householdId, screenId,
        policy: config.networkPolicy?.(req.householdId) });
      const station = req.screen?.sharedLayout && req.screen.id === screenId
        && await currentStationRequest(req, 'screens.read');
      const account = req.roomAdmission === 'screens.read' || (req.user?.sid && !req.authIdentity &&
        req.householdId === config.installationHousehold);
      const anonymous = admittedSharedRead(req) && !req.authIdentity && !req.user && !req.screen && !req.get('Authorization')
        && !/(?:^|;\s*)__Host-dayside_station=/.test(req.get('Cookie') ?? '');
      if (!station && !account) {
        if (!anonymous || (req.get('Origin') && req.get('Origin') !== req.protocol + '://' + req.get('Host'))) return res.sendStatus(403);
        if (screenId === 'adhoc') return res.json(builtInScreen('adhoc'));
        if (req.householdId !== config.installationHousehold || !networkViewAllowed(args())) return res.sendStatus(403);
      }
      const result = await screensQueryService.getScreen(screenId);
      if (result.outcome === 'not-found') {
        return res.status(404).json({ error: 'Screen not found', screenId });
      }
      if (result.outcome === 'invalid-config') {
        return res.status(400).json({
          error: 'Invalid screen config',
          message: 'Missing required "screen" field'
        });
      }
      if (!station && !account) {
        const projection = projectNetworkView({ ...args(), screen: result.screen });
        return projection ? res.json(projection) : res.sendStatus(403);
      }
      if (station) {
        if (!await currentStationRequest(req, 'screens.read')) return res.sendStatus(403);
        const { layout, resolution, theme } = result.screen;
        return res.json({ screen: screenId, layout, resolution, theme, room: { stationId: screenId, householdId: req.householdId } });
      }
      res.json(result.screen);
    })
  );

  // ==========================================================================
  // Error Handler Middleware
  // ==========================================================================

  router.use((err, req, res, next) => {
    logger.error?.('screens.router.error', {
      error: err.message,
      stack: err.stack,
      url: req.url,
      method: req.method,
    });
    sendInternalError(res, { error: err.message });
  });

  return router;
}

export default createScreensRouter;
