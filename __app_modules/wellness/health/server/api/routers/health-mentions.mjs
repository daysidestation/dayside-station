import { Router } from 'express';

/**
 * Create the health-mentions router. Endpoints power the dscli health
 * autocomplete dropdowns in the CoachChat composer.
 *
 * Deps: { mentionSuggestions }
 */
export function createHealthMentionsRouter({
  mentionSuggestions,
}) {
  const router = Router();

  // ── Internal helpers ──

  async function fetchPeriodsInternal({ userId, prefix, limit = 50 }) {
    return mentionSuggestions.periods({ userId, prefix, limit });
  }

  async function fetchRecentDaysInternal({ userId, prefix, has = null, days = 30, limit = 50 }) {
    return mentionSuggestions.recentDays({ userId, prefix, has, days, limit });
  }

  // ── Routes ──

  router.get('/periods', async (req, res) => {
    const userId = req.personal?.storageKey ?? req.query.user;
    if (!userId) return res.status(400).json({ error: 'user query param required' });
    const prefix = (req.query.prefix || '').toString().toLowerCase();
    res.json({ suggestions: await fetchPeriodsInternal({ userId, prefix }) });
  });

  router.get('/recent-days', async (req, res) => {
    const userId = req.personal?.storageKey ?? req.query.user;
    if (!userId) return res.status(400).json({ error: 'user query param required' });
    const prefix = (req.query.prefix || '').toString().toLowerCase();
    const days = Math.min(365, Math.max(1, parseInt(req.query.days, 10) || 30));
    const has = req.query.has || null;
    res.json({ suggestions: await fetchRecentDaysInternal({ userId, prefix, has, days }) });
  });

  router.get('/metrics', (req, res) => {
    const prefix = (req.query.prefix || '').toString().toLowerCase();
    res.json({ suggestions: mentionSuggestions.metrics({ prefix }) });
  });

  router.get('/all', async (req, res) => {
    const userId = req.personal?.storageKey ?? req.query.user;
    if (!userId) return res.status(400).json({ error: 'user query param required' });
    const prefix = (req.query.prefix || '').toString().toLowerCase();

    res.json({ suggestions: await mentionSuggestions.all({ userId, prefix }) });
  });

  return router;
}

export default createHealthMentionsRouter;
