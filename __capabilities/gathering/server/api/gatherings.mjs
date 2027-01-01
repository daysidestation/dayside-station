import express from 'express';
import { asyncHandler } from '#system/http/middleware/index.mjs';
import { sendInternalError } from '#api/utils/internalError.mjs';

const STATUS = { invalid: 400, missing: 404, conflict: 409 };

/**
 * The gatherings, mounted at `/api/v1/gatherings`.
 *
 *   GET  /open                              → { gatherings: [{ id, lastInputAt, callLive, people }] }, the newest first, counts and no names
 *   POST /                                  → { gathering, visit }   { attendee, screen } starts one
 *   GET  /:id?visit=                        → { gathering }          as this screen may see it
 *   POST /:id/join                          → { gathering, visit }   { attendee, screen }
 *   POST /:id/seen                          → { gathering }          { visit, input?, ready? }
 *   POST /:id/end                           → { gathering }          { visit }
 *   POST /:id/activities                    → { gathering }          { visit, kind, setup? } opens one
 *   POST /:id/activities/:activityId/pause  → { gathering }          { visit }, and so /resume and /close
 *   POST /:id/activities/:activityId/part   → { gathering }          { visit, part, attendeeId? }
 *   POST /:id/activities/:activityId/act    → { gathering }          { visit, action }
 *
 * `visit` says which screen asks. It is a handle and no secret: what a request may see and do follows from how it came in. A refusal is `{ error, message }`: 400 for a request that
 * makes no sense, 404 for what is not there, 409 for what cannot be done now.
 *
 * @param {Object} deps
 * @param {Object} deps.service
 * @param {(req: Object) => boolean} deps.fromHome  how the request came in, which nothing in its body can say
 */
export function createGatheringsRouter({ service, fromHome, logger }) {
  const router = express.Router();
  const run = action => asyncHandler(async (req, res) => {
    try {
      return res.json(await action(req, req.body ?? {}));
    } catch (error) {
      if (error?.name === 'GatheringError') return res.status(STATUS[error.kind]).json({ error: error.code, message: error.message });
      logger.error?.('gathering.route-failed', { method: req.method, route: req.route.path, code: error?.code ?? error?.name });
      return sendInternalError(res, { error: 'gathering_failed' });
    }
  });
  /** How this request came in. It goes with every call, and nothing in a body can say it. */
  const from = req => (fromHome(req) ? 'home' : 'outside');
  const arrival = (req, { attendee, screen }) => ({ attendee, screen, from: from(req) });
  /** `pick` names what is taken from the body and the address, besides the visit. */
  const changed = (method, pick = () => ({})) => run(async (req, body) => ({
    gathering: await service[method](req.params.id, { ...pick(body, req.params), visit: body.visit, from: from(req) }),
  }));
  const on = '/:id/activities/:activityId';
  const activity = (_body, { activityId }) => ({ activityId });

  router.get('/open', run(() => ({ gatherings: service.listOpen() })));
  router.post('/', run((req, body) => service.start(arrival(req, body))));
  router.get('/:id', run(req => ({ gathering: service.viewFor(req.params.id, req.query.visit, { from: from(req) }) })));
  router.post('/:id/join', run((req, body) => service.join(req.params.id, arrival(req, body))));
  router.post('/:id/seen', changed('seen', ({ input, ready }) => ({ input, ready })));
  router.post('/:id/end', changed('end'));
  router.post('/:id/activities', changed('openActivity', ({ kind, setup }) => ({ kind, setup })));
  router.post(`${on}/pause`, changed('pauseActivity', activity));
  router.post(`${on}/resume`, changed('resumeActivity', activity));
  router.post(`${on}/close`, changed('closeActivity', activity));
  router.post(`${on}/part`, changed('takePart', ({ part, attendeeId }, { activityId }) => ({ activityId, part, attendeeId })));
  router.post(`${on}/act`, changed('act', ({ action }, { activityId }) => ({ activityId, action })));
  return router;
}
