import express from 'express';
import { asyncHandler } from '#system/http/middleware/index.mjs';

const statuses = {
  accepted: 200,
  stale_sequence: 409,
  review_asset_identity_changed: 409,
  policy_busy: 503,
  policy_unavailable: 503,
  review_source_unconfigured: 503,
  review_source_unavailable: 502,
};

export function createReviewUpdatesRouter({ reviewUpdates, checkAuthority, maxBundleBytes }) {
  const router = express.Router();
  const mediaType = 'application/octet-stream';

  function denyAuthority(res, decision) {
    return res.status(decision.status).json({ code: decision.code, reason: 'authority_required' });
  }

  const requireAuthority = asyncHandler(async (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    const decision = await checkAuthority(req);
    if (!decision.allowed) return denyAuthority(res, decision);
    next();
  });

  const readBundle = express.raw({ type: mediaType, limit: maxBundleBytes, inflate: false });
  router.post('/import', requireAuthority, (req, res, next) => {
    if (!req.is(mediaType)) return res.status(415).json({ reason: 'binary_review_bundle_required' });
    readBundle(req, res, error => {
      if (error) return res.status(error.status ?? 400).json({ reason: 'invalid_review_bundle' });
      next();
    });
  }, handle((req, options) => reviewUpdates.importReviewBundle(req.body, options)));

  router.post('/refresh', requireAuthority, handle((_req, options) => reviewUpdates.refreshReview(options)));

  function handle(apply) {
    return asyncHandler(async (req, res) => {
      let decision;
      const result = await apply(req, { authorize: async () => {
        decision = await checkAuthority(req);
        return decision.allowed;
      } });
      if (result.reason === 'authority_required') return denyAuthority(res, decision);
      return res.status(statuses[result.reason] ?? 400).json(result);
    });
  }

  return router;
}
