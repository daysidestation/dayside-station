import express from 'express';
import { asyncHandler } from '#system/http/middleware/index.mjs';

const failureCodes = {
  invalid_selection: 400,
  invalid_input: 400,
  invalid_book_manifest: 422,
  pack_review_unavailable: 503,
  pack_catalog_unavailable: 503,
  json_required: 415,
  pack_unavailable: 404,
  catalog_unavailable: 503,
  policy_unavailable: 503,
  artifact_source_unconfigured: 503,
  install_unavailable: 503,
  publication_uncertain: 503,
  install_busy: 409,
  insufficient_space: 507,
  download_unavailable: 502,
  download_interrupted: 502,
  length_mismatch: 502,
  hash_mismatch: 502,
};

export function createStarterPackAdminRouter({ packs, packReview, checkAuthority }) {
  const router = express.Router();

  function handle(action) {
    return asyncHandler(async (req, res) => {
      res.set('Cache-Control', 'no-store');
      let decision;
      async function authorize() {
        try {
          decision = await checkAuthority(req);
        } catch {
          decision = { allowed: false, status: 503, code: 'HOUSEHOLD_AUTHORITY_UNAVAILABLE' };
        }
        return decision.allowed;
      }
      const denied = () => res.status(decision.status).json({ code: decision.code, reason: 'authority_required' });
      if (!await authorize()) return denied();
      const check = async () => {
        if (!await authorize()) throw Object.assign(new Error('Owner authority required'), { code: 'authority_required', status: decision.status });
      };
      let output;
      try { output = await action(req, { authorize }, check); }
      catch (error) {
        if (!error.status) throw error;
        output = { status: 'failed', reason: error.code, ...(error.code === 'pack_disabled' && { message: error.message }) };
      }
      if (output.reason === 'authority_required') return denied();
      const status = output.reason ? (failureCodes[output.reason] ?? 409) : 200;
      return res.status(status).json(output);
    });
  }

  const reviewing = operation => handle((req, _options, check) => packReview ? operation(req, check)
    : { status: 'failed', reason: 'pack_review_unavailable' });
  router.get('/packs', reviewing((_req, check) => packReview.browse(check)));
  router.post('/packs/preview', reviewing((req, check) => packReview.preview(req.body, check)));
  router.post('/packs/install', reviewing((req, check) => packReview.confirm(req.body, check)));
  router.get('/packs/:packId', handle((req, options) => packs.packStatus(req.params.packId, options)));
  router.get('/packs/:packId/plan', handle((req, _options, check) =>
    packReview ? packReview.previewPack(req.params.packId, req.query.version, check)
      : { status: 'failed', reason: 'pack_review_unavailable' }));
  router.post('/packs/:packId/install', handle((req, _options, check) => {
    if (!req.is('application/json')) return { status: 'failed', reason: 'json_required' };
    if (!req.body || Object.keys(req.body).length !== 2
      || typeof req.body.version !== 'string' || typeof req.body.reviewId !== 'string') {
      return { status: 'failed', reason: 'invalid_selection' };
    }
    if (!packReview) return { status: 'failed', reason: 'pack_review_unavailable' };
    return packReview.confirmPack(req.params.packId, req.body.version, req.body.reviewId, check);
  }));
  router.post('/packs/:packId/disable', handle((req, options) => {
    if (!req.is('application/json')) return { disabled: false, reason: 'json_required' };
    return packs.disablePack(req.params.packId, options);
  }));
  router.post('/packs/:packId/rollback', handle((req, options) => {
    if (!req.is('application/json')) return { status: 'failed', reason: 'json_required' };
    return packs.rollbackPack(req.params.packId, options);
  }));
  return router;
}
