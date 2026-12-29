import express from 'express';
import { sendInternalError } from '#api/utils/internalError.mjs';

export function instructRouter({ readToday, logger }) {
  const router = express.Router();
  router.get('/today', async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    try {
      const { studyDay, roster } = await readToday.execute({ identity: req.authIdentity, householdId: req.householdId });
      return res.json({ studyDay, roster: roster.map(({ name, state }) => ({ name, state })) });
    } catch (error) {
      if (error.code === 'instruct_denied') return res.status(403).json({ error: 'Access denied' });
      logger?.error?.('instruct.today.failed', { code: error.code ?? 'unavailable' });
      return sendInternalError(res, { error: 'School is unavailable' });
    }
  });
  return router;
}
