import express from 'express';

export function roomRouter({ rooms, actorFor, logger }) {
  const router = express.Router();
  function serve(operation) {
    return async (req, res) => {
      res.set('Cache-Control', 'no-store');
      try {
        res.json(await operation(req.params.id, actorFor(req), req.body));
      } catch (error) {
        const statuses = {
          not_found: 404,
          authorization_denied: 403,
          revision_conflict: 409,
          service_unavailable: 503,
          invalid_request: 422,
          invalid_reference: 422,
          invalid_pair: 422,
        };
        const status = Object.hasOwn(statuses, error?.code) ? statuses[error.code] : 500;
        if (status === 500) logger?.error?.('learning.room.failed', { method: req.method });
        res
          .status(status)
          .json({ code: status === 500 ? 'internal_error' : status === 422 ? 'invalid_request' : error.code });
      }
    };
  }
  router.get('/:id', serve(rooms.read));
  router.post('/:id', serve(rooms.execute));
  router.post('/:id/pair', serve(rooms.pair));
  router.post('/:id/disconnect', serve(rooms.disconnect));
  return router;
}
