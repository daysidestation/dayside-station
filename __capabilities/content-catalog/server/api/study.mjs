import { Router } from 'express';

// What a refused layout save answers over HTTP.
const LAYOUT_REFUSALS = {
  invalid_request: [422, 'invalid_request'],
  invalid_layout: [422, 'invalid_layout'],
  conflict: [409, 'dashboard_conflict'],
  write_failed: [503, 'dashboard_unavailable'],
};

// Resolve the target from the authorized list. Neither a content key nor
// a progress namespace supplied by the caller is ever used for a write.
export function createStudyRouter({ lists, memory, householdId, catalog, layoutService, viewerForRequest }) {
  const router = Router();
  router.use((req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    if (req.householdId && req.householdId !== householdId) return res.sendStatus(403);
    next();
  });

  function account(req, res, next) {
    const identity = req.authIdentity;
    const signedIn = identity ? identity.session && identity.actor?.kind === 'account' : req.user?.sid;
    if (!signedIn) return res.sendStatus(401);
    const owner = identity ? identity.membership?.personId : req.user.sub;
    const storageKey = identity?.membership?.storageKey ?? owner;
    const household = identity ? identity.householdId : req.user.hid;
    const safe = key => typeof key === 'string' && /^[\w-][\w.-]*$/.test(key);
    if (!owner || !safe(storageKey) || !safe(household) || household !== householdId ||
        identity?.membership?.active === false ||
        (identity?.membership?.householdId && identity.membership.householdId !== household) ||
        [req.query.household, req.query.householdId, req.body?.household, req.body?.householdId]
          .some(id => id !== undefined && id !== household)) return res.sendStatus(403);
    res.locals.scope = { owner, storageKey, household };
    res.locals.access = { owner, householdId: household };
    next();
  }

  router.get('/catalog', account, async (req, res, next) => {
    try {
      res.json({ sources: await catalog.index(householdId, res.locals.access) });
    } catch (error) { next(error); }
  });
  router.get('/catalog/:name', account, async (req, res, next) => {
    const { name } = req.params;
    if (!/^[\w-]+$/.test(name)) return res.sendStatus(404);
    const { cursor, medium } = req.query;
    try {
      const page = await catalog.page(name, householdId, res.locals.access, { cursor, medium });
      if (!page) return res.sendStatus(404);
      res.json(page);
    } catch (error) {
      if (error.status === 400) return res.sendStatus(400);
      next(error);
    }
  });

  function dashboard(req, res) {
    try {
      if (req.method !== 'PUT') return res.json(layoutService.read(res.locals.scope));
      const result = layoutService.save(res.locals.scope, req.body);
      if (result.outcome === 'saved') return res.json(result.layout);
      const [status, code] = LAYOUT_REFUSALS[result.outcome];
      return res.status(status).json({ code });
    } catch {
      return res.status(503).json({ code: 'dashboard_unavailable' });
    }
  }
  router.get('/dashboard-layout', account, dashboard);
  router.put('/dashboard-layout', account, dashboard);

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
