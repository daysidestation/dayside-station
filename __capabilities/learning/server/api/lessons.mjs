import express from 'express';
const statuses = {
  lesson_invalid: 422,
  lesson_missing: 404,
  lesson_conflict: 409,
  lesson_forbidden: 403,
};

export function lessonRouter({ cards, artwork, lessons, actorFor, canPublish, log }) {
  const router = express.Router();
  router.use((req, res, next) => {
    const actor = actorFor(req);
    if (!actor) return res.sendStatus(401);
    if (!canPublish(actor)) return res.sendStatus(403);
    res.locals.lessonActor = actor;
    res.set('Cache-Control', 'no-store');
    next();
  });
  const handle = (operation) => async (req, res, next) => {
    try {
      const result = await operation(req.params, req.body ?? {}, res.locals.lessonActor);
      const event =
        req.path.endsWith('/publish') && result.certification
          ? 'learning.certification'
          : req.path === '/cards/print'
            ? 'learning.packet'
            : req.path === '/cards/scan'
              ? 'learning.capture'
              : null;
      if (event) log?.(event, { revision: result.revision, outcome: 'ok' });
      res.json(result);
    } catch (error) {
      if (!Object.hasOwn(statuses, error?.code)) return next(error);
      const status = statuses[error.code];
      res.status(status).json({ error: error.message, details: error.details });
    }
  };
  for (const action of ['print', 'scan', 'crop', 'view', 'voice']) {
    router.post(
      '/cards/' + action,
      handle((_, body) => cards[action](body)),
    );
  }
  router.get(
    '/students',
    handle(() => lessons.workflow.people()),
  );
  router.post(
    '/:id/return',
    handle(({ id }, body, actor) => lessons.workflow.sendBack(id, actor, body)),
  );
  router.get(
    '/',
    handle(() => lessons.list()),
  );
  router.post(
    '/images',
    handle(async (_, { data }) => ({
      src: '/api/v1/learning/images/' + (await artwork.upload(data)),
    })),
  );
  router.get(
    '/:id/draft',
    handle(({ id }) => lessons.getDraft(id)),
  );
  router.put(
    '/:id/draft',
    handle(({ id }, { draft, expectedRevision }, actor) => {
      if (draft?.id !== id)
        throw Object.assign(Error('Invalid draft ID'), { code: 'lesson_invalid', details: [] });
      return lessons.saveDraft(draft, expectedRevision, actor);
    }),
  );
  router.get(
    '/:id/preview',
    handle(({ id }) => lessons.preview(id)),
  );
  router.post(
    '/:id/publish',
    handle(({ id }, { expectedRevision, confirmed }, actor) =>
      lessons.publish(id, expectedRevision, actor, confirmed === true),
    ),
  );
  router.get(
    '/:id/history',
    handle(({ id }) => lessons.history(id)),
  );
  router.get(
    '/:id/published',
    handle(({ id }) => lessons.getPublished(id)),
  );
  router.get(
    '/:id/published/:revision',
    handle(({ id, revision }) => lessons.getPublished(id, Number(revision))),
  );
  return router;
}

export function preparationRouter({ lessons, actorFor, artwork, cards, log }) {
  const router = express.Router();
  const workflow = lessons.workflow;
  function handle(operation) {
    return async (req, res, next) => {
      res.set('Cache-Control', 'no-store');
      const actor = actorFor(req);
      if (!actor?.id || actor.foreign) return res.sendStatus(403);
      try {
        const result = await operation(req.params.id, actor, req.body ?? {});
        if (req.path.endsWith('/submit')) log?.('learning.submission', { revision: result.revision });
        res.json(result);
      } catch (error) {
        if (!Object.hasOwn(statuses, error.code)) return next(error);
        const status = statuses[error.code];
        if (status === 403 || status === 409)
          log?.(status === 403 ? 'learning.access.denied' : 'learning.revision.conflict', { status });
        res.status(status).json({ error: error.message });
      }
    };
  }
  const mine = handle((_, actor) => workflow.mine(actor));
  // A screen at home where nobody signed in has no lessons of its own.
  router.get('/', (req, res, next) => (req.openAtHome && !actorFor(req)?.id
    ? res.set('Cache-Control', 'no-store').json([]) : mine(req, res, next)));
  router.get('/:id', handle(workflow.open));
  router.put('/:id', handle(workflow.edit));
  router.post(
    '/:id/submit',
    handle((id, a, b) => workflow.submit(id, a, b.expectedRevision)),
  );
  router.post(
    '/:id/search',
    handle((id, a, b) => workflow.search(id, a, b.expectedRevision, b.term)),
  );
  router.post(
    '/:id/voice',
    handle((id, a, b) => workflow.upload(id, a, b.expectedRevision, 'voice', () => cards.voice(b))),
  );
  router.post(
    '/:id/image',
    handle((id, a, b) =>
      workflow.upload(
        id,
        a,
        b.expectedRevision,
        'image@1',
        async () => '/api/v1/learning/images/' + (await artwork.upload(b.data)),
      ),
    ),
  );
  return router;
}

// The editor fetches draft assets with its bearer. Released assets, and
// legacy ones listed by ID, retain opaque URLs for playback on the audience screen.
const assetBindings = new WeakMap();

// The shared dispatcher recognizes only these installed handlers and their
// closed-over visibility checks, including the separate image/voice formats.
export function learningAssetBinding(path, layer) {
  const binding = assetBindings.get(layer);
  return binding?.path === path && layer.route.stack.length === 1
    && layer.route.stack[0].handle === binding.handler ? binding.resolve : null;
}

export function imageRouter(artwork, cards, allowed) {
  const router = express.Router();
  router.get('/voice/:id', async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      if (!(await allowed(req, req.params.id, 'voice'))) return res.sendStatus(404);
      const bytes = await cards.readVoice(req.params.id);
      if (!bytes) return res.sendStatus(404);
      res.set('X-Content-Type-Options', 'nosniff').type('audio/wav').send(bytes);
    } catch (error) {
      next(error);
    }
  });
  router.get('/:id', async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      if (!(await allowed(req, req.params.id, 'image@1'))) return res.sendStatus(404);
      const bytes = await artwork.read(req.params.id);
      if (!bytes) return res.sendStatus(404);
      res.set('X-Content-Type-Options', 'nosniff').type('jpeg').send(bytes);
    } catch (error) {
      next(error);
    }
  });
  for (const [path, use] of [['/voice/:id', 'voice'], ['/:id', 'image@1']]) {
    const layer = router.stack.find(row => row.route?.path === path);
    assetBindings.set(layer, { path: '/api/v1/learning/images' + path, handler: layer.route.stack[0].handle,
      resolve: req => allowed(req, req.params.id, use) });
  }
  return router;
}
