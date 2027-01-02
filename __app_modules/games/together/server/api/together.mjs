import express from 'express';
import { asyncHandler } from '#system/http/middleware/index.mjs';
import { sendInternalError } from '#api/utils/internalError.mjs';
import { TITLES } from '../../portable/together.mjs';

/**
 * A screens roster that never throws: a failed read of the device list is no
 * screens, logged, so the lobby and an invitation answer instead of failing.
 */
export function guardScreens(screens, logger = null) {
  return {
    list() {
      try { return screens.list(); } catch (error) {
        logger?.warn?.('together.screens.list-failed', { error: error?.message });
        return [];
      }
    },
    nameOf(id) {
      return this.list().find((screen) => screen.id === id)?.name ?? null;
    },
    reach: (id) => screens.reach(id),
  };
}

/**
 * Invitations between two screens, mounted on the piano-games router at
 * `/together` (so `/api/v1/piano-games/together`).
 *
 *   GET  /lobby?title=&screenId=     → { lobby }       who waits, who can be invited, the computer
 *   POST /invitations                → { invitation }  { title, from: { screenId, player }, to, timing? }. 409
 *                                      `earlier_invitation` (with `invitation`), 409 `screen_unavailable` (with `why`)
 *   POST /invitations/:id/cancel     → { invitation }  { by }
 *   POST /invitations/:id/answer     → { invitation }  { by, play, invitee? }
 *   POST /invitations/:id/report     → { invitation }  { by, blocked: { reason } }
 *   GET  /screens/:screenId          → { shown, queued, out }
 *
 * A refusal is `{ error, message }` with the invitation service's status, and
 * 404 `not_found` for one the server does not have.
 */
export function createTogetherRouter({ service, screens, open, lobbyFor, logger = null }) {
  if (!service || typeof lobbyFor !== 'function') throw new Error('createTogetherRouter requires service and lobbyFor');
  const router = express.Router();
  const roster = guardScreens(screens, logger);

  const run = (action, answer = 'invitation') => asyncHandler(async (req, res) => {
    try {
      const result = await action(req);
      return res.json(answer ? { [answer]: result } : result);
    } catch (error) {
      if (error?.code && error.status) {
        return res.status(error.status).json({
          error: error.code,
          message: error.message,
          ...(error.invitation ? { invitation: error.invitation } : {}),
          ...(error.reason ? { why: error.reason } : {}),
        });
      }
      logger?.error?.('together.route-failed', { path: req.path, error: error?.message });
      return sendInternalError(res, { error: 'together_failed' });
    }
  });
  const body = (req) => req.body || {};

  router.get('/lobby', run(async (req) => {
    const { title, screenId } = req.query;
    if (!TITLES.includes(title)) return Promise.reject(refusal('unknown_title', `Unknown title: ${title}`));
    if (typeof screenId !== 'string' || !screenId) return Promise.reject(refusal('unknown_screen', 'screenId is required'));
    return lobbyFor({ title, screenId, invitations: open(), screens: roster });
  }, 'lobby'));
  router.post('/invitations', run((req) => service.invite(body(req))));
  router.post('/invitations/:id/cancel', run((req) => service.cancel(req.params.id, body(req))));
  router.post('/invitations/:id/answer', run((req) => service.answer(req.params.id, body(req))));
  router.post('/invitations/:id/report', run((req) => service.report(req.params.id, body(req))));
  router.get('/screens/:screenId', run((req) => service.forScreen(req.params.screenId), null));
  return router;
}

function refusal(code, message) {
  return Object.assign(new Error(message), { code, status: 400 });
}

export default createTogetherRouter;
