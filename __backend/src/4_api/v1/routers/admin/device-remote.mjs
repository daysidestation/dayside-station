import express from 'express';
import { asyncHandler } from '#system/http/middleware/index.mjs';

const STATUS_BY_CODE = Object.freeze({
  INVALID_DEVICE_ID: 400,
  INVALID_REMOTE_DEVICE_INPUT: 400,
  INVALID_ACTION: 400,
  DEVICE_NOT_FOUND: 404,
  NOT_DAYSIDE_ANDROID: 422,
  DAYSIDE_ANDROID_UNSUPPORTED: 501,
  DAYSIDE_ANDROID_CONFIGURATION_ERROR: 503,
  DAYSIDE_ANDROID_TIMEOUT: 504,
  DAYSIDE_ANDROID_UNREACHABLE: 502,
  DAYSIDE_ANDROID_AUTH_REJECTED: 502,
  DAYSIDE_ANDROID_COMMAND_REJECTED: 502,
  DAYSIDE_ANDROID_INVALID_RESPONSE: 502,
  // The device is in a state where the command cannot run; its message is
  // plain words for the operator and is passed through (status below 500).
  DAYSIDE_ANDROID_CONFLICT: 409,
  DAYSIDE_ANDROID_DEPENDENCY_FAILED: 502,
  DAYSIDE_ANDROID_DEVICE_TIMEOUT: 504,
  // A drill refused because someone could be using the device, or because the device has
  // no idle rule; its message is plain words for the operator.
  DRILL_REFUSED_GAME_ON_SCREEN: 409,
  DRILL_REFUSED_CHILD_ACTIVE: 409,
  DRILL_NO_IDLE_RULE: 409,
  // The piano power drill's own refusals: no plug or no supervisor here, a drill or a
  // repair already running, the piano switched off at its own switch.
  DRILL_UNAVAILABLE: 409,
  DRILL_BUSY: 409,
  DRILL_PIANO_OFF: 409,
  DRILL_POWER_UNKNOWN: 503,
  // Whether anyone is there could not be read (the log store is down): try again later.
  DRILL_IDLE_UNKNOWN: 503,
});

const SAFE_MESSAGE_BY_CODE = Object.freeze({
  DAYSIDE_ANDROID_UNSUPPORTED: 'This device cannot perform that action.',
  DAYSIDE_ANDROID_CONFIGURATION_ERROR: 'The kiosk app is not configured correctly for this device.',
  DAYSIDE_ANDROID_TIMEOUT: 'The kiosk app did not respond in time.',
  DAYSIDE_ANDROID_UNREACHABLE: 'The kiosk app is unreachable.',
  DAYSIDE_ANDROID_AUTH_REJECTED: 'The kiosk app rejected the configured token.',
  DAYSIDE_ANDROID_COMMAND_REJECTED: 'The kiosk app rejected the command.',
  DAYSIDE_ANDROID_INVALID_RESPONSE: 'The kiosk app returned an unexpected response.',
  DAYSIDE_ANDROID_DEPENDENCY_FAILED: 'The kiosk answered, and something it depends on (a page or a download) failed.',
  DAYSIDE_ANDROID_DEVICE_TIMEOUT: 'The kiosk answered, and gave up waiting on a page or a download.',
  DRILL_IDLE_UNKNOWN: 'The drill was refused: whether anyone is using the device could not be read.',
  DRILL_POWER_UNKNOWN: 'The drill was refused: whether the piano is on could not be read.',
});

export function createAdminDeviceRemoteRouter({ service, logger = console } = {}) {
  if (!service) throw new Error('createAdminDeviceRemoteRouter requires service');
  const router = express.Router({ mergeParams: true });

  // The installed remote service controls only the primary device registry.
  router.use(asyncHandler(async (req, res, next) => {
    if (req.verifyWorkload && (!req.dispatchHouseholdId || req.householdId !== req.dispatchHouseholdId)) {
      return res.sendStatus(404);
    }
    if (!req.verifyWorkload) return next();
    if (!req.authorizeRemote) return res.sendStatus(403);
    return req.authorizeRemote(() => next());
  }));

  router.get('/status', asyncHandler(async (req, res) => {
    res.json(await service.getStatus(req.params.deviceId));
  }));

  router.get('/screenshot', asyncHandler(async (req, res) => {
    const screenshot = await service.getScreenshot(req.params.deviceId);
    res.set({
      'Content-Type': screenshot.contentType || 'image/png',
      'Cache-Control': 'no-store',
      'X-Captured-At': screenshot.capturedAt,
      'Content-Disposition': `inline; filename="${req.params.deviceId}-screenshot.png"`,
    });
    res.send(screenshot.buffer);
  }));

  router.get('/settings', asyncHandler(async (req, res) => {
    res.json(await service.getSettings(req.params.deviceId));
  }));

  router.post('/actions/:action', asyncHandler(async (req, res) => {
    res.json(await service.performAction(req.params.deviceId, req.params.action, req.body || {}, req.user?.sub ?? null));
  }));

  router.put('/settings/:key', asyncHandler(async (req, res) => {
    res.json(await service.updateSetting(req.params.deviceId, req.params.key, req.body?.value));
  }));

  // The session player: one experience unlocked for one household member.
  router.get('/session', asyncHandler(async (req, res) => {
    res.json(await service.getSession(req.params.deviceId));
  }));

  router.post('/session', asyncHandler(async (req, res) => {
    res.json(await service.startSession(req.params.deviceId, req.body || {}));
  }));

  router.post('/session/end', asyncHandler(async (req, res) => {
    res.json(await service.endSession(req.params.deviceId));
  }));

  router.use((error, req, res, _next) => {
    const status = STATUS_BY_CODE[error?.code] || (error?.name === 'ValidationError' ? 400 : 500);
    let safeMessage = status < 500
      ? error.message
      : (SAFE_MESSAGE_BY_CODE[error?.code] || 'Internal server error');
    // The device's own reason for not supporting an action is a fixed phrase
    // ("device owner required"), so the operator gets to see it. Anything
    // that does not look like one short line is left out.
    const reason = error?.code === 'DAYSIDE_ANDROID_UNSUPPORTED' ? error.reason : null;
    if (typeof reason === 'string' && /^[\w ,.'()/-]{1,120}$/.test(reason)) {
      safeMessage = `${safeMessage.replace(/\.$/, '')}: ${reason}.`;
    }
    const level = status >= 500 ? 'error' : 'warn';
    logger[level]?.('admin.deviceRemote.httpError', {
      deviceId: req.params.deviceId,
      code: error?.code || 'INTERNAL',
      status,
    });
    res.status(status).json({
      ok: false,
      error: safeMessage,
      code: error?.code || 'INTERNAL',
    });
  });

  return router;
}

export default createAdminDeviceRemoteRouter;
