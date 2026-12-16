import express from 'express';
import { asyncHandler, errorHandlerMiddleware } from '#system/http/middleware/index.mjs';
import { RewardError } from '../application/RewardEpisodeService.mjs';

const CHILD_ID = /^[a-z0-9_-]{1,64}$/i;
const MAX_CHILD_IDS = 20;

function childIdOf(value) {
  if (typeof value !== 'string' || !CHILD_ID.test(value)) throw new TypeError('childId is invalid');
  return value;
}

function childIdsOf(raw) {
  if (typeof raw !== 'string') throw new TypeError('childIds must be one comma-separated string');
  const ids = raw.split(',').map((id) => id.trim());
  if (ids.length === 0 || ids.length > MAX_CHILD_IDS) throw new TypeError(`childIds must list 1-${MAX_CHILD_IDS} ids`);
  return ids.map(childIdOf);
}

function text(body, key) {
  const value = body?.[key];
  if (typeof value !== 'string' || value.length === 0) throw new TypeError(`${key} must be a non-empty string`);
  return value;
}

function percentOf(body) {
  const value = body?.percent;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100) {
    throw new TypeError('percent must be a number from 0 to 100');
  }
  return value;
}

/**
 * Reward episodes: one earned episode per child per school day.
 * Mounted at /api/v1/fitness/reward-episodes.
 */
export function createFitnessRewardEpisodesRouter({ service, householdId }) {
  const router = express.Router();
  router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

  const boundary = (operation, { noContent = false } = {}) => asyncHandler(async (req, res) => {
    try {
      const result = await operation(req);
      if (noContent) res.status(204).end();
      else res.json(result);
    } catch (error) {
      if (error instanceof RewardError) {
        res.status(error.status).json({ error: error.code, ...error.extra });
        return;
      }
      if (error instanceof TypeError) error.status = 400;
      throw error;
    }
  });

  router.get('/', boundary((req) => service.status({ householdId, childIds: childIdsOf(req.query.childIds) })));
  router.get('/:childId/options', boundary((req) => service.options({ householdId, childId: childIdOf(req.params.childId) })));
  router.post('/:childId/scan', boundary((req) => service.openScan({ householdId, childId: childIdOf(req.params.childId) })));
  router.post('/:childId/claim', boundary((req) => {
    const childId = childIdOf(req.params.childId);
    const intentId = text(req.body, 'intentId');
    const setId = text(req.body, 'setId');
    const episodeId = text(req.body, 'episodeId');
    return service.claim({ householdId, childId, intentId, setId, episodeId });
  }));
  router.post('/:childId/resume', boundary((req) => service.resume({
    householdId, childId: childIdOf(req.params.childId), intentId: text(req.body, 'intentId'),
  })));
  router.post('/:childId/complete', boundary((req) => service.complete({
    householdId, childId: childIdOf(req.params.childId), episodeId: text(req.body, 'episodeId'), percent: percentOf(req.body),
  }), { noContent: true }));

  router.use(errorHandlerMiddleware({ shape: 'string' }));
  return router;
}
