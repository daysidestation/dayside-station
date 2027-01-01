import express from 'express';
import { asyncHandler } from '#system/http/middleware/index.mjs';
import { sendInternalError } from '#api/utils/internalError.mjs';

const STATUS = { invalid: 400, missing: 404, conflict: 409 };

/**
 * The gatherings, mounted at `/api/v1/gatherings`.
 *
 *   GET  /open                              → { gatherings: [{ id, lastInputAt, callLive, people }] }, counts and no names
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
 * `visit` says which screen asks. It is a handle and no secret. A refusal is `{ error, message }`: 400 for a request that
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
  const changed = action => run(async (req, body) => ({ gathering: await action(req.params, body) }));

  const arrival = (req, { attendee = null, screen }) => {
    const from = fromHome(req) ? 'home' : 'outside';
    // Only at home may a screen come in with nobody on it: from outside, somebody says who they are.
    if (attendee === null && from === 'home') return { screen, attendee };
    return { screen, attendee: attendee === null || (typeof attendee === 'object' && !Array.isArray(attendee)) ? { ...attendee, from } : attendee };
  };

  router.get('/open', run(() => ({ gatherings: service.listOpen() })));
  router.post('/', run((req, body) => service.start(arrival(req, body))));
  router.get('/:id', run(req => ({ gathering: service.viewFor(req.params.id, req.query.visit) })));
  router.post('/:id/join', run((req, body) => service.join(req.params.id, arrival(req, body))));
  router.post('/:id/seen', changed(({ id }, { visit, input, ready }) => service.seen(id, { visit, input, ready })));
  router.post('/:id/end', changed(({ id }, { visit }) => service.end(id, { visit })));
  router.post('/:id/activities', changed(({ id }, { visit, kind, setup }) => service.openActivity(id, { visit, kind, setup })));
  router.post('/:id/activities/:activityId/pause', changed(({ id, activityId }, { visit }) => service.pauseActivity(id, { visit, activityId })));
  router.post('/:id/activities/:activityId/resume', changed(({ id, activityId }, { visit }) => service.resumeActivity(id, { visit, activityId })));
  router.post('/:id/activities/:activityId/close', changed(({ id, activityId }, { visit }) => service.closeActivity(id, { visit, activityId })));
  router.post('/:id/activities/:activityId/part', changed(({ id, activityId }, { visit, part, attendeeId }) => service.takePart(id, { visit, activityId, part, attendeeId })));
  router.post('/:id/activities/:activityId/act', changed(({ id, activityId }, { visit, action }) => service.act(id, { visit, activityId, action })));
  return router;
}
