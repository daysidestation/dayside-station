import express from 'express';
import { LessonError, MissingLesson, RevisionConflict, Forbidden } from '../application/ports/LessonPorts.mjs';

export function lessonRouter({ lessons, actorFor, canPublish }) {
  const router = express.Router();
  router.use((req, res, next) => {
    const actor = actorFor(req);
    if (!actor) return res.sendStatus(401);
    if (!canPublish(actor)) return res.sendStatus(403);
    res.locals.lessonActor = actor;
    res.set('Cache-Control', 'no-store');
    next();
  });
  const handle = operation => async (req, res, next) => {
    try {
      res.json(await operation(req.params, req.body ?? {}, res.locals.lessonActor));
    } catch (error) {
      if (!(error instanceof LessonError)) return next(error);
      const status = error instanceof RevisionConflict ? 409 : error instanceof MissingLesson ? 404 :
        error instanceof Forbidden ? 403 : 422;
      res.status(status).json({ error: error.message, details: error.details });
    }
  };
  router.get('/:id/draft', handle(({ id }) => lessons.getDraft(id)));
  router.put('/:id/draft', handle(({ id }, { draft, expectedRevision }) => {
    if (draft?.id !== id) throw new LessonError('Invalid draft ID');
    return lessons.saveDraft(draft, expectedRevision);
  }));
  router.get('/:id/preview', handle(({ id }) => lessons.preview(id)));
  router.post('/:id/publish', handle(({ id }, { expectedRevision }, actor) => lessons.publish(id, expectedRevision, actor)));
  router.get('/:id/history', handle(({ id }) => lessons.history(id)));
  router.get('/:id/published', handle(({ id }) => lessons.getPublished(id)));
  router.get('/:id/published/:revision', handle(({ id, revision }) => lessons.getPublished(id, Number(revision))));
  return router;
}
