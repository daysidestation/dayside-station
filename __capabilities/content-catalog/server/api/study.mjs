import { Router } from 'express';

// Resolve the target from the authorized list. Neither a content key nor
// a progress namespace supplied by the caller is ever used for a write.
export function createStudyRouter({ lists, memory, householdId }) {
  const router = Router();
  router.use((req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    if (req.householdId && req.householdId !== householdId) return res.sendStatus(403);
    next();
  });

  router.get('/watchlists', async (req, res, next) => {
    try {
      const available = await lists.studyLists(householdId);
      res.json({ lists: available.map(({ name, title }) => ({ name, title })) });
    } catch (error) { next(error); }
  });

  async function schedule(req, res, next) {
    try {
      const { name } = req.params;
      if (!/^[\w-]+$/.test(name)) return res.sendStatus(404);
      const medium = req.query.medium === 'listen' ? 'listen' : 'read';
      const result = await lists.studySchedule(name, householdId, { medium });
      if (!result?.eligible) return res.status(404).json({ error: 'Watchlist unavailable' });
      res.locals.study = result;
      next();
    } catch (error) { next(error); }
  }

  router.get('/watchlists/:name', schedule, (req, res) => res.json(res.locals.study));
  router.post('/watchlists/:name/progress', schedule, (req, res) => {
    const { uid, version, action, verse, undoToken } = req.body ?? {};
    const { items, namespace } = res.locals.study;
    const chapter = items.find(item => item.uid === uid);
    const edition = chapter?.editions.find(item => item.version === version);
    if (!edition?.storageKey || !namespace) return res.sendStatus(404);
    if (!['complete', 'bookmark', 'undo'].includes(action)
      || (action === 'bookmark' && (!Number.isSafeInteger(verse) || verse < 1 || verse > 10000))
      || (action === 'undo' && typeof undoToken !== 'string')) {
      return res.status(400).json({ error: 'Invalid progress update' });
    }

    const token = action === 'complete' ? crypto.randomUUID() : null;
    const saved = memory.updateStudyProgress(edition.storageKey, namespace, previous => {
      if (action === 'bookmark') return { ...previous, studyVerse: verse };
      if (action === 'undo') {
        if (previous?.studyUndo?.token !== undoToken) return undefined;
        const restored = previous.studyUndo.before;
        return previous.studyVerse ? { ...restored, studyVerse: previous.studyVerse } : restored;
      }
      const duration = previous?.duration || edition.duration || 0;
      // Keep just one undo snapshot. Never nest earlier snapshots.
      const { studyUndo, ...before } = previous ?? {};
      return {
        ...before, playhead: duration, duration, percent: 100, spots: {}, lastDevice: null,
        skipped: false, skippedAt: null, completedAt: before.completedAt || new Date().toISOString(),
        studyUndo: { token, before: previous ? before : null },
      };
    });
    if (!saved) return res.status(409).json({ error: 'Progress changed. Refresh to see the latest position.' });
    res.json(action === 'complete' ? { undoToken: token } : { saved: true });
  });
  return router;
}
