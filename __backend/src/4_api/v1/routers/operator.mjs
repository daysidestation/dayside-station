import { Router, json } from 'express';
import { accessErrorStatus } from '../../utils/accessErrorStatus.mjs';

export function createOperatorRouter({ authority, extractProof }) {
  const router = Router();
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  router.use(json({ limit: '4kb' }));

  router.get('/preflight', async (req, res) => {
    res.json(await authority.preflight(extractProof(req)));
  });
  router.post('/confirm-adult', async (req, res) => {
    res.json(await authority.confirmAdult(req.body ?? {}, extractProof(req)));
  });
  router.post('/bootstrap-owner', async (req, res) => {
    res.json(await authority.bootstrapOwner(req.body ?? {}, extractProof(req)));
  });
  router.use((error, _req, res, next) => {
    const status = accessErrorStatus(error);
    if (!status) return next(error);
    return res.status(status).json({ code: error.code ?? 'unknown_household' });
  });
  return router;
}
