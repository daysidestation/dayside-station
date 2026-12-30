/**
 * Admin Director Router: starts the demo household from a named moment.
 *
 * Mounted at /api/v1/admin/director, in the demo household only. Everywhere
 * else these addresses answer 404.
 * - GET  /moments  - the moments, in order
 * - GET  /status   - the last start, the current moment and the recording take
 * - POST /start    - { moment } begins a start and answers 202 while it runs
 */
import express from 'express';
import { asyncHandler } from '#system/http/middleware/index.mjs';

const REFUSALS = {
  unknown_moment: [400, 'There is no moment with this name.'],
  start_in_progress: [409, 'Another start is in progress.'],
  take_open: [409, 'A recording take is open. End it first.'],
  start_failed: [500, 'The start did not begin, and the demo is as it was. The reason is in the station\'s log.'],
};

/** @param {{director: Object, checkAuthority: Function}} config `checkAuthority` asks whether the requester is an administrator */
export function createAdminDirectorRouter({ director, checkAuthority }) {
  if (typeof checkAuthority !== 'function') throw new TypeError('The Director requires checkAuthority');
  const router = express.Router();
  const answer = run => asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const { allowed, status = 403, code = 'forbidden' } = await checkAuthority(req);
    if (!allowed) return res.status(status).json({ code, error: 'Sign in as an administrator to continue.' });
    return run(req, res);
  });

  router.get('/moments', answer(async (_req, res) => res.json({ moments: await director.listMoments() })));
  router.get('/status', answer(async (_req, res) => res.json(await director.status())));
  router.post('/start', answer(async (req, res) => {
    const outcome = await director.start(req.body?.moment);
    if (!outcome.refused) return res.status(202).json(outcome);
    const [status, error] = REFUSALS[outcome.refused];
    return res.status(status).json({ code: outcome.refused, error });
  }));
  return router;
}

/** Remains available after erasing the fictional cast, only on an armed station. */
export function createDemoResetRouter({ demoReset, checkAuthority }) {
  const router = express.Router();
  router.post('/reset', asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!req.user?.sub) return res.status(401).json({ code: 'login_required' });
    const { allowed, status = 403 } = await checkAuthority(req);
    if (!allowed) return res.status(status).json({ code: 'forbidden' });
    if (!req.is('application/json') || !demoReset.request(req.body, res)) {
      return res.status(409).json({ code: 'reset_not_confirmed' });
    }
    return res.status(202).json({ restarting: true });
  }));
  return router;
}
