import express from 'express';
export function createGuidedLessonRouter({ service, grants, teacherGate, householdId, exchange }) {
  const router = express.Router();
  const base = '/:learnerId/:courseId';
  const handle = (operation) => async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const { learnerId, courseId } = req.params;
    const scope = { learnerId, courseId };
    if (![learnerId, courseId].every((v) => /^[a-z0-9][a-z0-9_-]*$/i.test(v)))
      return res.sendStatus(400);
    const authorized = () => {
      if (operation === 'staff') {
        if (!req.user?.sub || !teacherGate) return false;
        try {
          teacherGate.assert({
            userId: req.user.sub,
            action: 'school.guided-lesson.read',
            context: scope,
          });
          return true;
        } catch {
          return false;
        }
      }
      return grants?.verify(req.get('X-School-Guided-Grant'), scope)?.ok === true;
    };
    try {
      if (!authorized()) return res.sendStatus(403);
      if (operation === 'staff') return res.json(await service.report(scope));
      const body = req.body ?? {};
      const result =
        operation === 'get' || operation === 'open'
          ? await service.open(scope, operation === 'get')
          : await service.action(
              scope,
              { ...body, type: operation === 'actions' ? body.type : operation },
              authorized,
            );
      if (!authorized()) return res.sendStatus(403);
      res.json(result);
    } catch (error) {
      res.sendStatus([400, 403, 409].includes(error.status) ? error.status : 503);
    }
  };
  if (exchange)
    router.post('/exchange' + base + '/:action', express.json({ limit: '256kb' }), async (req, res) => {
      res.set('Cache-Control', 'no-store');
      const { learnerId, courseId, action } = req.params;
      const scope = { learnerId, courseId };
      const body = req.body ?? {};
      const { lessonId } = body;
      if (![learnerId, courseId].every((v) => /^[a-z0-9][a-z0-9_-]{0,127}$/i.test(v)))
        return res.sendStatus(400);
      if (!req.user?.sub || req.user.hid !== householdId || !teacherGate) return res.sendStatus(403);
      try {
        teacherGate.assert({ userId: req.user.sub, action: 'school.lesson.exchange', context: scope });
      } catch {
        return res.sendStatus(403);
      }
      try {
        if (action === 'workbook') return res.json(await exchange.workbook(scope));
        if (action === 'read') return res.json(await exchange.read(scope, body.id));
        if (action === 'command') return res.json(await exchange.command(scope, body.id, body.command));
        if (typeof lessonId !== 'string' || !/^[a-z0-9_-]{1,128}$/i.test(lessonId))
          return res.sendStatus(400);
        const input = { ...scope, lessonId };
        switch (action) {
          case 'draft':
            return res.json(await exchange.draft(input, body, req.user.sub));
          case 'review':
            return res.json(await exchange.review(input));
          case 'adopt':
            return res.json(await exchange.adopt(input, body));
          case 'start':
            return res.json(
              await exchange.start(input, body.revision, body.bindings, body.mappingVersion),
            );
          default:
            return res.sendStatus(404);
        }
      } catch (error) {
        res.sendStatus([400, 403, 409].includes(error.status) ? error.status : 503);
      }
    });
  router.get('/staff' + base, handle('staff'));
  router.get(base, handle('get'));
  for (const operation of ['open', 'hint', 'answer', 'actions', 'close'])
    router.post(base + '/' + operation, express.json({ limit: '2mb' }), handle(operation));
  return router;
}
