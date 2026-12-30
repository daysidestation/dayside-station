import { readRewardScope } from './rewardScope.mjs';
import express from 'express';
import { requireSignedMember } from '#system/http/middleware/requireSignedMember.mjs';
import { asyncHandler, errorHandlerMiddleware } from '#system/http/middleware/index.mjs';

/**
 * Household economy API — per-user wallets, earn/deposit, and metered spend sessions.
 *
 * Thin HTTP layer: input pass-through + delegation to the injected EconomyService
 * (except `source`: deposit stamps `admin`, earn `api`, whatever the body says),
 * which owns policy resolution, ledger writes, and wallet snapshots. Domain errors
 * (ValidationError → 400, EntityNotFoundError → 404) are shaped by
 * errorHandlerMiddleware({ shape: 'string' }).
 *
 * Routes (mounted at /api/v1/economy):
 *   GET  /users/:userId/wallet                          → { userId, balance, balances: {silver, gold, gems, pearls}, session }   (`balance` is the silver figure)
 *   POST /users/:userId/deposit                         → { userId, balance }
 *   POST /users/:userId/adjust  {delta, ref, note, currency='silver'} → { userId, currency, adjusted, duplicate, balance, balances } (signed, idempotent on ref; gold and pearls may be fractional; silver and gems are whole)
 *   POST /users/:userId/earn                            → { userId, earned, capped, duplicate, balance }
 *   POST /users/:userId/sessions                        → { userId, sessionId, balance, drainPerSecond }
 *   POST /users/:userId/sessions/:sessionId/settle      → { userId, balance, depleted }   (coins = CUMULATIVE consumed)
 *   POST /users/:userId/sessions/:sessionId/close       → { userId, balance }             (coins = CUMULATIVE consumed)
 *   GET  /users/:userId/bank                            → { studyDay, balances, history, settlement, pass: {[privilege]}, offers, weekEndsAt, weekEndsOn }
 *   POST /users/:userId/passes                {privilege, coin}            → { userId, pass, balances }
 *   POST /users/:userId/passes/:passId/consume {playedMs}                   → { userId, pass, duplicate }
 *   POST /users/:userId/passes/:passId/refund  {playedMs, reason}           → { userId, pass, refunded, duplicate, balances }
 *
 * Passes are `authorization: trust`: no PIN, a kid buys their own; the user
 * only has to exist. Refusals carry their code: PASS_CAP, PASS_NOT_SOLD,
 * PASS_NOT_ACTIVE, PASS_REFUND_CLOSED → 409 (a well-formed ask the current
 * state or catalog refuses); PASS_UNAFFORDABLE → 402 with `{coin, price,
 * balance, shortfall}`; an unknown pass → 404; bad input → 400.
 *
 * An adjust the market config cannot hold is a 400 with its code: OFF_GRID (a
 * fraction finer than the currency's configured precision) or
 * UNKNOWN_CURRENCY (a currency the config does not list).
 */
const PASS_STATUS = Object.freeze({
  PASS_CAP: 409, PASS_NOT_SOLD: 409, PASS_NOT_ACTIVE: 409, PASS_REFUND_CLOSED: 409, PASS_UNAFFORDABLE: 402,
});
const ADJUST_STATUS = Object.freeze({ OFF_GRID: 400, UNKNOWN_CURRENCY: 400 });

/** A refusal in `statuses` answers with its own status (and a pass's shortfall); anything else goes to the error middleware. */
const refusingRoute = (statuses) => (fn) => asyncHandler(async (req, res, next) => {
  try {
    res.json(await fn(req));
  } catch (err) {
    const status = statuses[err?.code];
    if (!status) throw err;
    const details = err.code === 'PASS_UNAFFORDABLE' && err.details ? err.details : {};
    res.status(status).json({ error: err.message, code: err.code, ...details });
  }
});
const passRoute = refusingRoute(PASS_STATUS);
const adjustRoute = refusingRoute(ADJUST_STATUS);

export function createEconomyRouter({ economyService, reviews = null, bankService = null, bankSettlement = null, rewardEvents = null, displayLearners = () => [], logger = console }) {
  if (!economyService) throw new Error('createEconomyRouter requires economyService');
  const router = express.Router();

  // Even in Warn mode a home address, selected learner or paired screen cannot sign a result.
  const reviewRoute = asyncHandler(async (req, res) => {
    const { actor, membership } = req.authIdentity;
    const write = req.method === 'POST';
    const { context, action } = (write ? req.body : req.query) ?? {};
    if (!['earnings', 'fitness', 'school', 'piano', 'arcade'].includes(context)
        || Object.keys(req.query).some(key => write || key !== 'context')
        || Object.keys(req.body ?? {}).some(key => !write || !['context', 'action'].includes(key))) {
      return res.sendStatus(400);
    }
    if (!reviews) return res.sendStatus(503);
    const reviewer = { actor: actor.id, person: membership.storageKey, context };
    try {
      if (write) {
        const { state } = await reviews.peer(req.params.id, { ...reviewer, action });
        return res.json({ state });
      }
      const rows = await reviews.forPeer(reviewer);
      res.json({ ...(req.canDecideResult === false && { readOnly: true }), reviews: rows.map(({ id, activity, learner, score, unit }) => ({ id, activity, learner, score, unit })) });
    } catch (error) {
      const status = { FORBIDDEN: 403, STALE_PREVIEW: 409, BAD_REQUEST: 400 }[error.code];
      if (!status) throw error;
      res.sendStatus(status);
    }
  });
  router.get('/reviews', requireSignedMember, reviewRoute);
  router.post('/reviews/:id', requireSignedMember, reviewRoute);

  router.get('/events', asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    try {
      const scope = await readRewardScope(req, { operation: '/economy/events',
        displayLearners: req.screen?.shared || req.accessEnforced === false ? await displayLearners() : [] });
      if (!rewardEvents) return res.sendStatus(503);
      res.json(await rewardEvents.read({ scope, after: req.query.after }));
    } catch (error) {
      if ([400, 401, 403, 503].includes(error.status)) return res.sendStatus(error.status);
      throw error;
    }
  }));

  router.get('/users/:userId/wallet', asyncHandler(async (req, res) => {
    res.json(await economyService.getBalance(req.params.userId));
  }));

  // `source` is the server's, never the body's: a body naming `payout` or
  // `week-close` must not pass for a ledger entry those jobs wrote.
  router.post('/users/:userId/deposit', asyncHandler(async (req, res) => {
    const { amount, note } = req.body || {};
    res.json(await economyService.deposit(req.params.userId, { amount, note, source: 'admin' }));
  }));

  // A grown-up's signed reconciliation (e.g. reversing an over-payment under
  // `reverse:<payout ref>`, which the payout then counts as un-paid).
  // Idempotent on `ref`; stamped `admin` whatever the body says.
  router.post('/users/:userId/adjust', adjustRoute((req) => {
    const { delta, ref, note = null, currency = 'silver' } = req.body || {};
    return economyService.adjust(req.params.userId, { delta, ref, note, currency, source: 'admin' });
  }));
  router.post('/users/:userId/earn', asyncHandler(async (req, res) => {
    const { action, ref, amount } = req.body || {};
    res.json(await economyService.earn(req.params.userId, { action, ref, amount, source: 'api' }));
  }));

  router.post('/users/:userId/sessions', asyncHandler(async (req, res) => {
    res.json(await economyService.openSession(req.params.userId, req.body || {}));
  }));

  router.post('/users/:userId/sessions/:sessionId/settle', asyncHandler(async (req, res) => {
    res.json(await economyService.settleSession(req.params.userId, {
      sessionId: req.params.sessionId,
      coins: req.body?.coins,
    }));
  }));

  router.post('/users/:userId/sessions/:sessionId/close', asyncHandler(async (req, res) => {
    res.json(await economyService.closeSession(req.params.userId, {
      sessionId: req.params.sessionId,
      coins: req.body?.coins ?? 0,
    }));
  }));

  if (bankService) {
    router.get('/users/:userId/bank', asyncHandler(async (req, res) => {
      if (req.screen?.shared) return res.sendStatus(403);
      const open = req.accessEnforced === false && !req.accessData;
      const passOnly = req.query.pass === 'piano.games';
      let bankScope;
      if (open) {
        try {
          const learners = await displayLearners();
          bankScope = await readRewardScope(req, passOnly
            ? { operation: '/earnings/rewards', context: 'piano', displayLearners: learners }
            : { operation: '/economy/users/:userId/bank', action: 'economy.history', displayLearners: learners });
        } catch (error) {
          if ([401, 403].includes(error.status)) return res.sendStatus(error.status);
          throw error;
        }
      }
      res.set('Cache-Control', 'no-store');
      if (passOnly) return res.json(await bankService.pianoPass(req.params.userId));
      const bank = await bankService.bank(req.params.userId);
      if (!bankSettlement || bank.mode !== 'live' || (!open && req.accessData?.projectionId !== 'economy.history.response')) {
        return res.json(bank);
      }
      let settlement = null;
      try {
        const scope = bankScope ?? await readRewardScope(req, { operation: '/economy/users/:userId/bank', action: 'economy.history',
          displayLearners: open ? await displayLearners() : [] });
        settlement = await bankSettlement({ scope, learnerId: req.params.userId });
      } catch (error) {
        // Missing evidence must not take down the independently authorized ledger.
        logger.warn?.('economy.bank.settlement-unavailable', { status: error.status });
      }
      res.json({ ...bank, settlement });
    }));
  }

  // Only these fields are read from a body; `source` is always the pass's own.
  router.post('/users/:userId/passes', passRoute((req) => {
    const { privilege, coin } = req.body || {};
    return economyService.buyPass(req.params.userId, { privilege, coin });
  }));

  router.post('/users/:userId/passes/:passId/consume', passRoute((req) => economyService.consumePass(req.params.userId, {
    passId: req.params.passId, playedMs: req.body?.playedMs ?? null,
  })));

  router.post('/users/:userId/passes/:passId/refund', passRoute((req) => economyService.refundPass(req.params.userId, {
    passId: req.params.passId, playedMs: req.body?.playedMs, reason: req.body?.reason ?? null,
  })));

  // Expected errors → { error: "<message>", code }; unexpected 500s → hidden.
  router.use(errorHandlerMiddleware({ shape: 'string' }));

  return router;
}

export default createEconomyRouter;
