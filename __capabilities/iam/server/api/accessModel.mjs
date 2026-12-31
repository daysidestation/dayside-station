import { Router } from 'express';

/**
 * The access model, read-only, for an administrator: in every mode, with or
 * without scoped sign-in and whether or not the contracts are installed.
 *
 * `authorize(req)` is the Admin parent's own administrator check, asked again
 * for each request: `{ allowed }`, or `{ allowed: false, status, code }`.
 * `model()` gives the current model. `refusals(question)` gives what enforcement
 * would refuse, from the warning log: `{ available, ... }`, or `{ invalid: code }`.
 * `coverage(req, question)` asks the policy's evaluator about one caller: its
 * answer, or `{ status }` when it cannot be asked.
 * __docs/reference/iam/access-model.md
 */
export function createAccessModelRouter({ model, authorize, refusals = null, coverage = null, logger = null }) {
  if (typeof model !== 'function' || typeof authorize !== 'function') throw new TypeError('The access model needs a model and an administrator check');
  const router = Router();
  const word = value => typeof value === 'string' ? value.slice(0, 200) : '';
  const answer = find => async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      const { allowed, status = 403, code = 'forbidden' } = await authorize(req) ?? {};
      if (allowed !== true) return res.status(status).json({ code });
      const found = find(await model(), req);
      return found === null || found === undefined ? res.status(404).json({ code: 'not_found' }) : res.json(found);
    } catch (error) {
      logger?.error?.('access.model.unavailable', { error: error.message });
      return res.status(503).json({ code: 'access_model_unavailable' });
    }
  };
  // The warning log is another machine's to answer. When it cannot, the page is told so and keeps working.
  router.get('/refusals', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const since = word(req.query.since) || '24h';
    let matchesCaller = null;
    try {
      const { allowed, status = 403, code = 'forbidden' } = await authorize(req) ?? {};
      if (allowed !== true) return res.status(status).json({ code });
      const { query } = req;
      // Express's simple parser keeps bracketed arrays as literal keys.
      // Ignoring one here would answer with the whole household.
      const keys = Object.keys(query);
      if (keys.some(key => key.startsWith('group['))) return res.status(400).json({ code: 'invalid_group' });
      if (keys.some(key => key.startsWith('role['))) return res.status(400).json({ code: 'invalid_role' });
      const byRole = Object.hasOwn(query, 'role');
      const byGroup = Object.hasOwn(query, 'group');
      if (byGroup && byRole) return res.status(400).json({ code: 'invalid_group' });
      if (byGroup || byRole) {
        const scope = (await model({ fresh: true })).refusalScope(byGroup ? { group: query.group } : { role: query.role });
        if (scope?.invalid) return res.status(400).json({ code: scope.invalid });
        if (!scope?.matchesCaller) return res.status(404).json({ code: 'not_found' });
        matchesCaller = scope.matchesCaller;
      }
    } catch (error) {
      logger?.error?.('access.model.unavailable', { error: error.message });
      return res.status(503).json({ code: 'access_model_unavailable' });
    }
    const nothing = reason => ({ available: false, reason, since, total: 0, refusals: 0, kinds: [], callers: [], routes: [], notJudged: null });
    if (!refusals) return res.json(nothing('log_store_not_configured'));
    try {
      const { query } = req;
      const found = await refusals({ since, matchesCaller, callerKind: word(query.callerKind) || null, callerId: word(query.callerId) || null,
        operationId: word(query.operation) || null, permission: word(query.permission) || null, limit: word(query.limit) || undefined });
      return found?.invalid ? res.status(400).json({ code: found.invalid }) : res.json(found);
    } catch (error) {
      logger?.error?.('access.refusals.failed', { error: error.message });
      return res.json(nothing('report_failed'));
    }
  });
  router.get('/model', answer(view => view.summary()));
  router.get('/operations', answer((view, { query }) => view.operations({
    query: word(query.query), channel: word(query.channel) || null, limit: query.limit, offset: query.offset,
  })));
  router.get('/operations/:id', answer((view, { params }) => view.operation(params.id)));
  router.get('/permission-tree', answer(view => view.permissionTree()));
  router.get('/operation-tree', answer((view, { query }) => query.survey === '1' ? view.surveyPage(Number(word(query.offset))) : view.operationTree({
    channel: word(query.channel) || 'http', query: word(query.query), group: word(query.group) || null, service: word(query.service) || null,
    rows: query.rows === '1', offset: Number(word(query.offset)),
  })));
  router.get('/permissions/:id', answer((view, { params }) => view.permission(params.id)));
  router.get('/roles/:id', answer((view, { params }) => view.role(params.id)));
  router.get('/system', answer(view => view.system()));
  router.get('/principals/:kind/:id', answer((view, { params, query }) =>
    view.principal(params.kind, params.id, { sources: query.sources })));
  router.get('/coverage/:kind/:id', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const { params: { kind, id }, query } = req;
    try {
      const { allowed, status = 403, code = 'forbidden' } = await authorize(req) ?? {};
      if (allowed !== true) return res.status(status).json({ code });
      const { targetType: type, targetId } = query;
      const named = value => typeof value === 'string' && value.length > 0 && value.length <= 512;
      // A target that was mistyped must not be answered as "no target chosen".
      const asked = Object.keys(query).length > 0;
      if (asked && (Object.keys(query).some(key => !['targetType', 'targetId'].includes(key)) || !named(type) || !named(targetId))) {
        return res.status(400).json({ code: 'invalid_target' });
      }
      const target = asked ? { type, id: targetId } : null;
      // Pairings, places and enrollments move no policy revision, so this is never answered from a kept model.
      const view = await model({ fresh: true });
      const question = view.coverageSubject(kind, id);
      if (!question) return res.status(404).json({ code: 'not_found' });
      let review = { status: 503, reason: question.reason };
      if (question.subject && coverage) {
        try { review = await coverage(req, { ...question, target }); } catch (error) {
          logger?.error?.('access.coverage.unavailable', { error: error.message });
        }
      }
      const found = view.coverage(kind, id, { target, review });
      return found ? res.json(found) : res.status(404).json({ code: 'not_found' });
    } catch (error) {
      logger?.error?.('access.model.unavailable', { error: error.message });
      return res.status(503).json({ code: 'access_model_unavailable' });
    }
  });
  router.get('/search', answer((view, { query }) => view.searchPage(word(query.query), {
    kind: word(query.kind) || null, limit: query.limit, offset: query.offset,
  })));
  return router;
}
