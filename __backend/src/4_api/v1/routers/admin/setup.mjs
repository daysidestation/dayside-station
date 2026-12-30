import express from 'express';
import { SetupProblem } from '#shared-contracts/setupProblems.mjs';

/**
 * Guided app settings, under /api/v1/admin/setup (administrators only, like
 * every Admin route).
 * - GET  /       every app's questions, answers and state
 * - POST /:app   write one app's settings: { revision, answers }
 */
export function createAdminSetupRouter({ appSetup, demoReset, logger = console }) {
  if (!appSetup) throw new Error('createAdminSetupRouter requires appSetup');
  const router = express.Router();
  const answer = operation => async (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    try {
      return res.json(await operation(req));
    } catch (error) {
      if (!(error instanceof SetupProblem)) return next(error);
      const { status, code, field, message } = error;
      return res.status(status).json({ code, field, error: message });
    }
  };
  router.get('/', answer(async req => {
    const settings = await appSetup.read();
    return demoReset && (await demoReset.checkAuthority(req)).allowed ? { ...settings, resetChallenge: demoReset.challenge } : settings;
  }));
  router.post('/:app', answer(async req => {
    const result = await appSetup.apply(req.params.app, req.body);
    logger.info?.('admin.setup.app.applied', { app: req.params.app, restartRequired: result.restartRequired });
    return result;
  }));
  return router;
}
