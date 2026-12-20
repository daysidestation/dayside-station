import express from 'express';

export function roomRouter({ rooms, actorFor }) {
  const router = express.Router();
  function serve(operation) {
    return async (req, res) => {
      res.set('Cache-Control', 'no-store');
      try {
        res.json(await operation(req.params.id, actorFor(req), req.body));
      } catch (error) {
        const status =
          { not_found: 404, authorization_denied: 403, revision_conflict: 409, service_unavailable: 503 }[
            error.code
          ] ?? 422;
        res.status(status).json({ code: status === 422 ? 'invalid_request' : error.code });
      }
    };
  }
  router.get('/:id', serve(rooms.read));
  router.post('/:id', serve(rooms.execute));
  router.post('/:id/pair', serve(rooms.pair));
  return router;
}
