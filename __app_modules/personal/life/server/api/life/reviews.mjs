import { Router } from 'express';
import { sendInternalError } from '#api/utils/internalError.mjs';
import { createReviewAccess } from "./reviewAccess.mjs";

// A refusal is an error with one of these codes. Both 404 codes give the same
// body, so an id that does not exist, an id that belongs to someone else and
// an id that is not in the id format cannot be told apart.
const REFUSALS = Object.freeze({
  not_found: 404, invalid_segment: 404,
  invalid: 400,
  stale_revision: 409, sealed: 409, frozen: 409, baseline_required: 409, not_sealed: 409, followup_done: 409, exists: 409,
  not_due: 409, load_limit: 409, review_limit: 409,
});
const SAVE_SECTIONS = ['cursor', 'question', 'period', 'memory', 'materials', 'evidence', 'added', 'decisions', 'letter'];

const pick = (body, fields) => Object.fromEntries(fields.filter((field) => body[field] !== undefined).map((field) => [field, body[field]]));

/**
 * Review routes. Mounted on the Life router ahead of its username middleware
 * and its request logger.
 *
 * The review id travels in the JSON body and never in the path or the query,
 * so every call that names a review is a POST. Only the named fields of a body
 * are read. A log line written here carries a reason code and nothing else:
 * no id, no text and no error message (an fs message holds the file path).
 *
 * @param {Object} deps
 * @param {Object} deps.reviewService
 * @param {(ownerKey: string) => boolean} deps.isReviewOwner
 * @param {Object} [deps.logger]
 */
export default function createReviewRouter({ reviewService, isReviewOwner, logger = null }) {
  const router = Router();
  router.use(createReviewAccess({ isReviewOwner }));

  const answer = (status, handler) => async (req, res) => {
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    try {
      res.status(status).json(await handler(req.reviewOwner, body));
    } catch (error) {
      const refusal = typeof error?.code === 'string' ? REFUSALS[error.code] : undefined;
      if (refusal === 404) return res.status(404).json({ error: 'not_found' });
      if (refusal) return res.status(refusal).json({ error: error.code });
      logger?.error?.('life.review.request-failed', {
        reason: typeof error?.code === 'string' ? error.code : (error?.name ?? 'Error'),
      });
      return sendInternalError(res, { error: 'save_failed' });
    }
  };

  router.get('/', answer(200, async (owner) => ({ reviews: await reviewService.list(owner) })));
  router.get('/due', answer(200, async (owner) => ({ due: await reviewService.due(owner) })));
  router.post('/', answer(201, (owner, body) => reviewService.create(owner, { question: body.question, period: body.period })));
  router.post('/load', answer(200, (owner, body) => reviewService.open(owner, { id: body.id })));
  router.post('/save', answer(200, (owner, body) => reviewService.save(owner, {
    id: body.id, revision: body.revision, patch: pick(body, SAVE_SECTIONS),
  })));
  router.post('/moments', answer(200, (owner, body) => reviewService.moments(owner, { id: body.id, revision: body.revision })));
  router.post('/seal', answer(200, (owner, body) => reviewService.seal(owner, { id: body.id, revision: body.revision })));
  router.post('/followup', answer(200, (owner, body) => reviewService.followUp(owner, {
    id: body.id, revision: body.revision, answers: pick(body, ['saw', 'affectedDay', 'worthIt', 'worthItNote', 'specific', 'repeat']),
  })));

  return router;
}
