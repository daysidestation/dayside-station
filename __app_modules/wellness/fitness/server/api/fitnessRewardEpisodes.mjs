import { sendInternalError } from '#api/utils/internalError.mjs';
import express from 'express';
import { asyncHandler, errorHandlerMiddleware } from '#system/http/middleware/index.mjs';
import { RewardError } from '../contracts/RewardError.mjs';

const CHILD_ID = /^[a-z0-9_-]{1,64}$/i;

/** The router's own input rejection: the only thing that answers 400 here. */
class InputError extends Error {
  constructor(field) { super(`invalid ${field}`); this.name = 'InputError'; this.field = field; }
}
const MAX_CHILD_IDS = 20;

function childIdOf(value, field = 'childId') {
  if (typeof value !== 'string' || !CHILD_ID.test(value)) throw new InputError(field);
  return value;
}

function childIdsOf(raw) {
  if (typeof raw !== 'string') throw new InputError('childIds');
  const ids = raw.split(',').map((id) => id.trim());
  if (ids.length === 0 || ids.length > MAX_CHILD_IDS) throw new InputError('childIds');
  return ids.map((id) => childIdOf(id, 'childIds'));
}

function text(body, key) {
  const value = body?.[key];
  if (typeof value !== 'string' || value.length === 0) throw new InputError(key);
  return value;
}

function percentOf(body) {
  const value = body?.percent;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100) {
    throw new InputError('percent');
  }
  return value;
}

/**
 * Reward episodes: one earned episode per child per school day.
 * Mounted at /api/v1/fitness/reward-episodes.
 */
export function createFitnessRewardEpisodesRouter({ service, householdId, logger = console }) {
  const router = express.Router();
  router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

  const boundary = (operation, { noContent = false } = {}) => asyncHandler(async (req, res) => {
    try {
      const result = await operation(req);
      if (noContent) res.status(204).end();
      else res.json(result);
    } catch (error) {
      if (error instanceof InputError) {
        res.status(400).json({ error: 'invalid-input', field: error.field });
      } else if (error instanceof RewardError) {
        res.status(error.status).json({ error: error.code, ...error.extra });
      } else {
        // Anything else is a server fault: log it, never echo it.
        logger?.error?.('fitness.reward_episode.http_error', {
          method: req.method, path: req.path, errorType: error?.name, error: error?.message, stack: error?.stack,
        });
        sendInternalError(res, { error: 'internal' });
      }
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
