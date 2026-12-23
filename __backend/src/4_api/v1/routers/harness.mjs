import { Router, json } from 'express';

/** Control surface of a synthetic installation. Mounted only on the harness listener. */
export function createHarnessRouter({ control }) {
  const router = Router();
  router.use(json({ limit: '1mb' }));
  router.all('/v1/:operation', async (req, res) => {
    const token = /^Bearer ([^\s]+)$/i.exec(req.get('Authorization') ?? '')?.[1] ?? null;
    const input = req.method === 'GET' ? { ...req.query } : req.body ?? {};
    const answer = await control.handle({ token, operation: `${req.method} /${req.params.operation}`, input });
    res.status(answer.status).json(answer.body);
  });
  return router;
}
