import { recordEmbeddedAuthority } from '#system/http/embeddedAuthority.mjs';
import { fixedHttpRefusal } from '#system/http/fixedHttpRefusal.mjs';
import { Router } from 'express';

export function createPrewarmRouter(config) {
  const { prewarmService } = config;
  if (!prewarmService) throw new Error('prewarmService is required');

  const router = Router();

  // HEAD must never redeem the one-use media capability.
  router.head('/:token', fixedHttpRefusal(405, 'GET required', { privateResponse: true }));
  router.get('/:token', (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    const url = prewarmService.redeem(req.params.token);
    if (!url) {
      return res.status(404).json({ error: 'Token not found or expired' });
    }
    res.json({ url });
  });

  if (typeof prewarmService.redeem === 'function') recordEmbeddedAuthority(router, 'prewarm', ['get /:token']);
  return router;
}

export default createPrewarmRouter;
