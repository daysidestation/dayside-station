import express from 'express';
import { asyncHandler } from '#system/http/middleware/index.mjs';
import { sendInternalError } from '#api/utils/internalError.mjs';

/**
 * Live chess between the piano and the tablet, mounted under the chess router
 * at `/live` (so `/api/v1/piano-games/chess/live`).
 *
 *   GET  /            → { games }   offered, being played, or ended a moment ago
 *   GET  /:id         → { game }
 *   POST /            → { game }    the piano offers ({ host, deviceId, key?, rematch? }) or re-hosts ({ restore })
 *   POST /:id/join    → { game }    { player: { id, name, visitor?, secret? }, deviceId }. A visitor is only asking: the
 *                                   game stays open, with them in `asking`
 *   POST /:id/answer  → { game }    { key, visitor, yes } the piano that offered with `key` lets a visitor in, or not
 *   POST /:id/move    → { game }    { by, ply, from, to, promotion? }
 *   POST /:id/presence→ { game }    { by, secret? }
 *   POST /:id/resign  → { game }    { by }
 *   POST /:id/leave   → { game }    { by, secret? }
 *   POST /:id/end     → { game }    { by } once the partner has been away long enough
 *   POST /invitations/hello → { view }  { screenId, player?, title? } a screen checks in (every second): the other screens
 *                                   and whether each can be invited, the invitation to answer, the one it sent
 *   POST /invitations → { invitation }  { title, from, to, player, gameId } a screen asks another to play the game it offered
 *   POST /invitations/:id/answer        { screenId, yes, player?, reason? } Play seats the player in the game
 *   POST /invitations/:id/cancel        { screenId }
 *   GET  /:id/screens → { screens } the screens of the house and how this game stands on each: 'opening', 'open',
 *                                   'failed' (it did not open) or null
 *   POST /:id/screens → { screens } { screenId, replace? } shows the game there. 409 `screen_busy` while it is in use
 *                                   and nobody said to replace that
 *
 * A refusal is 409 `{ error, game }` (the board as it is, for the screen to
 * catch up), also for someone who is not a player, and 404 for a game the server
 * does not have (the piano re-hosts it).
 */
export function createLiveChessRouter({ liveChess, screens = null, invitations = null, logger = null }) {
  if (!liveChess) throw new Error('createLiveChessRouter requires liveChess');
  const router = express.Router();

  const run = (action, answer = 'game') => asyncHandler(async (req, res) => {
    try {
      return res.json({ [answer]: await action(req) });
    } catch (error) {
      if (error?.code && error.status) {
        return res.status(error.status).json({ error: error.code, message: error.message, ...(error.game ? { game: error.game } : {}) });
      }
      logger?.error?.('chess.live.route-failed', { path: req.path, error: error?.message });
      return sendInternalError(res, { error: 'live_chess_failed' });
    }
  });
  const body = (req) => req.body || {};

  // One way to wait, invite and answer, for every two-player game. Before the `/:id` routes, which it shares a prefix with.
  if (invitations) {
    router.post('/invitations/hello', run((req) => invitations.hello(String(body(req).screenId ?? ''), { player: body(req).player, title: body(req).title }), 'view'));
    router.post('/invitations', run((req) => invitations.invite(body(req)), 'invitation'));
    router.post('/invitations/:invitationId/answer', run((req) => invitations.answer(req.params.invitationId, body(req)), 'invitation'));
    router.post('/invitations/:invitationId/cancel', run((req) => invitations.cancel(req.params.invitationId, body(req)), 'invitation'));
  }
  router.get('/', (req, res) => res.json({ games: liveChess.list() }));
  router.get('/:id', run((req) => liveChess.get(req.params.id)));
  router.post('/', run((req) => liveChess.offer(body(req))));
  router.post('/:id/join', run((req) => liveChess.join(req.params.id, body(req))));
  router.post('/:id/answer', run((req) => liveChess.answer(req.params.id, body(req))));
  router.post('/:id/move', run((req) => liveChess.move(req.params.id, body(req))));
  router.post('/:id/presence', run((req) => liveChess.presence(req.params.id, body(req))));
  router.post('/:id/resign', run((req) => liveChess.resign(req.params.id, body(req))));
  router.post('/:id/leave', run((req) => liveChess.leave(req.params.id, body(req))));
  router.post('/:id/end', run((req) => liveChess.end(req.params.id, body(req))));
  if (screens) {
    router.get('/:id/screens', run((req) => screens.list(req.params.id), 'screens'));
    router.post('/:id/screens', run((req) => screens.show(req.params.id, { screenId: body(req).screenId, replace: body(req).replace === true }), 'screens'));
  } else {
    router.get('/:id/screens', (_req, res) => res.json({ screens: [] }));
  }
  return router;
}

export default createLiveChessRouter;
