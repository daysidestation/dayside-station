import { sendInternalError } from '#api/utils/internalError.mjs';
/**
 * Launch API Router
 *
 * Endpoints:
 * - POST /api/v1/launch - Launch content on a target device
 *
 * @module api/v1/routers/launch
 */
import express from 'express';
import { splatPath } from '#api/utils/wildcard.mjs';

/**
 * Who asks: the session's member, never a field of the request, and only on a device of their own. A session on
 * a shared screen does not prove who is standing there, nor does one on a page that does not say where it runs.
 * Any id without `fleet:` counts as the person's own: it is a browser no household screen has claimed. A shared
 * computer, or a household screen on a page that does not name it, is taken for one too.
 * @param {(deviceId: string) => string|null} ownerOfDevice  the member the device belongs to, or null for a shared one
 * @returns {(req: object) => string|null}
 */
export const createSenderOf = (ownerOfDevice) => (req) => {
  const user = req.user?.sub;
  if (!user || req.deviceIdSource !== 'header') return null;
  const [kind, id] = [req.deviceId.slice(0, 6), req.deviceId.slice(6)];
  return kind !== 'fleet:' || ownerOfDevice(id) === user ? user : null;
};

/**
 * Create launch API router
 *
 * @param {Object} config
 * @param {Object} config.launchService - LaunchService for orchestrating content launches
 * @param {Function} [config.ownerOfDevice] - (deviceId) => the member the device belongs to, or null for a shared one
 * @param {Object} [config.logger] - Logger instance
 * @returns {express.Router}
 */
export function createLaunchRouter(config) {
  const { launchService, resolveAccessContext = null, ownerOfDevice = () => null, logger = console } = config;
  const router = express.Router();
  const isTheirs = (user, deviceId) => ownerOfDevice(deviceId) === user;

  const senderOf = createSenderOf(ownerOfDevice);

  /**
   * POST / - Launch content on a target device
   *
   * Body:
   * - contentId: string - Compound content ID (e.g., 'retroarch:n64/mario-kart-64')
   * - targetDeviceId: string - Device to launch on (e.g., 'shield-tv')
   */
  router.post('/', async (req, res) => {
    const { contentId, targetDeviceId } = req.body;

    if (!contentId) {
      return res.status(400).json({
        error: 'Missing required field: contentId'
      });
    }

    try {
      const accessContext = resolveAccessContext ? await resolveAccessContext(req,{targetDeviceId,activityId:contentId}) : undefined;
      const result = await launchService.launch({ contentId, targetDeviceId, senderId: senderOf(req), ...(accessContext && {accessContext}) });
      res.json(result);
    } catch (error) {
      const status = error.status ?? (error.name === 'ValidationError' ? 400
        : error.name === 'EntityNotFoundError' ? 404
        : 500);
      logger.error?.('launch.api.error', { contentId, targetDeviceId, error: error.message });
      res.status(status).json({
        error: error.message,
        ...(error.code && { code: error.code }),
        ...(error.details && { details: error.details })
      });
    }
  });

  /**
   * GET /intent/:contentId - Resolve launch intent params for a content ID.
   * Returns { target, params } a kiosk can use to launch apps directly
   * without ADB. Query `device` = the calling kiosk; without one nobody knows who asks or where.
   * Query `order` = the id that came with a launch sent to it, which tells the server who sent it.
   * A refused start answers 403 { code: OUTSIDE_SCHEDULE | SCHEDULE_UNREADABLE | PLAY_TIME_NEEDED | NOT_ELIGIBLE }.
   */
  router.get('/intent{/*splat}', async (req, res) => {
    const contentId = splatPath(req);
    if (!contentId) {
      return res.status(400).json({ error: 'Missing contentId' });
    }

    try {
      const accessContext = resolveAccessContext ? await resolveAccessContext(req,{activityId:contentId}) : undefined;
      // ?device= names the kiosk that will start the intent: the start is checked for that screen.
      const named = (name) => (typeof req.query?.[name] === 'string' && req.query[name] ? req.query[name] : null);
      const deviceId = named('device');
      // The screen asks for itself, so the session counts only on a device of that person's own.
      const sender = senderOf(req);
      const senderId = sender && deviceId && isTheirs(sender, deviceId) ? sender : null;
      const result = await launchService.resolveIntent(contentId, accessContext, { deviceId, senderId, orderId: named('order') });
      if (!result) {
        return res.status(404).json({ error: 'No launch intent found for ' + contentId });
      }
      res.json(result);
    } catch (error) {
      if (error.status >= 400 && error.status < 500) return res.status(error.status).json({error:error.message,code:error.code,...(error.details && {details:error.details})});
      logger.error?.('launch.intent.resolve.error', { contentId, error: error.message });
      sendInternalError(res, { error: error.message });
    }
  });

  return router;
}

export default createLaunchRouter;
