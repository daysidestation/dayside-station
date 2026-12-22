import express from 'express';
import { SetupProblem } from '#shared-contracts/setupProblems.mjs';

/**
 * Feature switches, under /api/v1/admin/features (administrators only, like
 * every Admin route).
 * - GET /     every switch, what it covers and its state
 * - PUT /:id  turn one on or off: { on }
 */
export function createAdminFeaturesRouter({ features, permissionsOf = () => [] }) {
  if (!features) throw new Error('createAdminFeaturesRouter requires features');
  const router = express.Router();
  const answer = operation => (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    try {
      return res.json(operation(req));
    } catch (error) {
      if (!(error instanceof SetupProblem)) return next(error);
      const { status, code, field, message } = error;
      return res.status(status).json({ code, field, error: message });
    }
  };
  router.get('/', answer(() => ({
    features: features.list().map(feature => ({ ...feature, permissions: permissionsOf(feature) })),
  })));
  router.put('/:id', answer(req => features.set(req.params.id, req.body?.on, req.user?.sub ?? null)));
  return router;
}
