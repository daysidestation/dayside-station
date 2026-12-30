/**
 * `/api/v1/earnings` — what the household's earn rules pay for a week of
 * evidence. READ-ONLY and reusable by any surface (teacher console, fitness,
 * admin): it prices and reports, and writes nothing to any ledger.
 *
 * Changing rates is NOT here. Each surface gates its own write route and
 * calls the same EarnRulesService with the actor it verified — the teacher
 * console's lives under `/api/v1/school/teacher/economy/…` behind the
 * TeacherGate (its capability cookie is scoped to /api/v1/school).
 *
 * Routes:
 *   GET /preview?week=YYYY-MM-DD              → the roster's week (display: the Gem
 *                                               Board's shared priced week when it is wired)
 *   GET /preview/:learnerId?week=YYYY-MM-DD   → one learner's week
 *   GET /rules                                → { ruleset, kinds }
 *   GET /workout/:sessionId                   → one workout's ring silver per learner in it
 *   GET /workout/:sessionId/paid              → what the bank actually minted for one workout, per learner (ledger entries; no projection)
 *   GET /standings                            → per learner: bank silver, week rings, gem
 *   GET /rewards?week=YYYY-MM-DD[&fresh=1]       → the Rewards Board: learners × gem categories
 *                                               (kept until new evidence or 60 s; fresh: re-read
 *                                               the evidence now, never the kept board)
 *
 * `week` is any study day inside the wanted Monday→Sunday week; omitted means
 * the current one. Use cases arrive built (api-no-apps / api-no-domains).
 */
import express from 'express';
import { resolveRewardScope } from './rewardScope.mjs';
import { asyncHandler, errorHandlerMiddleware } from '#system/http/middleware/index.mjs';

export function createEarningsRouter({ earningsPreview, earnRules, workoutEarnings = null, rewardsBoard = null, logger = console } = {}) {
  if (!earningsPreview?.preview || !earningsPreview?.roster) throw new Error('createEarningsRouter requires earningsPreview');
  if (!earnRules?.describe) throw new Error('createEarningsRouter requires earnRules');
  const router = express.Router();
  const scoped = (operation, action, handler) => asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    let scope;
    try {
      const displayLearners = req.screen?.shared || req.accessEnforced === false ? await earningsPreview.displayLearners?.() : [];
      scope = resolveRewardScope(req, { operation: '/earnings' + operation, action, displayLearners });
    } catch (error) {
      if ([401, 403].includes(error.status)) return res.sendStatus(error.status);
      throw error;
    }
    await handler(req, res, scope);
  });
  const sharedRead = (operation, action, handler) => {
    const check = scoped(operation, action, handler);
    const read = asyncHandler((req, res) => handler(req, res, null));
    return (req, res, next) => req.screen?.shared ? check(req, res, next) : read(req, res, next);
  };
  const displayPreview = ({ learnerId, learnerName, totals }) => ({ learnerId, learnerName, totals: { silver: totals?.silver } });
  const weekOf = (req) => (typeof req.query.week === 'string' && req.query.week ? req.query.week : null);

  router.get('/preview', sharedRead('/preview', 'earnings.roster.preview.read', async (req, res, scope) => {
    // A display read: the Portal asks for it beside /rewards, so both share one priced week.
    const week = weekOf(req);
    const roster = await (rewardsBoard?.pricedWeek ? rewardsBoard.pricedWeek({ week }) : earningsPreview.roster({ week }));
    res.set('Cache-Control', 'no-store').json(!scope ? roster : { learners: roster.learners.filter(l => scope.subjects.includes(l.learnerId)).map(displayPreview) });
  }));

  router.get('/preview/:learnerId', sharedRead('/preview/:learnerId', 'earnings.history', async (req, res, scope) => {
    const learner = await earningsPreview.preview({ learnerId: req.params.learnerId, week: weekOf(req) });
    res.set('Cache-Control', 'no-store').json(scope ? displayPreview(learner) : learner);
  }));

  router.get('/rules', asyncHandler(async (_req, res) => {
    res.set('Cache-Control', 'no-store').json(await earnRules.describe());
  }));

  const needWorkout = (res) => {
    if (workoutEarnings?.workout && workoutEarnings?.standings) return false;
    res.status(503).json({ error: 'workout earnings unavailable' });
    return true;
  };

  router.get('/workout/:sessionId/paid', sharedRead('/workout/:sessionId/paid', 'earnings.paid.read', async (req, res, scope) => {
    if (!workoutEarnings?.paid) { res.status(503).json({ error: 'workout earnings unavailable' }); return; }
    const paid = await workoutEarnings.paid(String(req.params.sessionId));
    res.set('Cache-Control', 'no-store').json(!scope ? paid : { sessionId: paid.sessionId, mode: paid.mode,
      learners: paid.learners.filter(l => scope.subjects.includes(l.learnerId)).map(({ learnerId, learnerName, wallet, entries }) => ({
        learnerId, learnerName, wallet: { silver: wallet?.silver },
        entries: entries.filter(e => e.silver > 0).map(({ txnId, at, silver }) => ({ txnId, at, silver })),
      })) });
  }));

  router.get('/workout/:sessionId', asyncHandler(async (req, res) => {
    if (needWorkout(res)) return;
    res.set('Cache-Control', 'no-store').json(await workoutEarnings.workout(String(req.params.sessionId)));
  }));

  router.get('/standings', sharedRead('/standings', 'earnings.roster.standings.read', async (req, res, scope) => {
    if (needWorkout(res)) return;
    const standings = await workoutEarnings.standings();
    res.set('Cache-Control', 'no-store').json(!scope ? standings : { mode: standings.mode,
      learners: standings.learners.filter(l => scope.subjects.includes(l.learnerId)).map(({ learnerId, learnerName, silver }) => ({ learnerId, learnerName, silver })) });
  }));

  router.get('/rewards', scoped('/rewards', 'earnings.roster.rewards.read', async (req, res, scope) => {
    if (!rewardsBoard?.view) { res.status(503).json({ error: 'rewards board unavailable' }); return; }
    const week = weekOf(req);
    if (req.query.week != null && (!week || !/^\d{4}-\d{2}-\d{2}$/.test(week)
        || !Number.isFinite(Date.parse(week)) || new Date(week).toISOString().slice(0, 10) !== week)) {
      return res.status(400).json({ error: 'week must be a real study day (YYYY-MM-DD)', code: 'INVALID_WEEK' });
    }
    res.json(await rewardsBoard.view({ scope, week, learnerId: req.query.learnerId, fresh: req.query.fresh === '1' }));
  }));

  router.use(errorHandlerMiddleware({ shape: 'string', logger }));
  return router;
}

export default createEarningsRouter;
