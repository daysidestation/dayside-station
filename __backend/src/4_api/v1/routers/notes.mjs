import { Router } from 'express';

const STATUS = { invalid_note: 400, note_not_found: 404, notebooks_unavailable: 409, note_id_taken: 409, page_unreadable: 422, invalid_picture: 415, picture_not_found: 404 };

/**
 * `notesFor(username)` answers `{ service }` for that person's notes, or
 * `{ refusal: { status, body } }` when they have none to open.
 */
export function createNotesRouter({ notesFor }) {
  const router = Router();

  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!req.user?.sub) return res.status(401).json({ error: 'Sign in to open Notes' });
    const { service, refusal } = notesFor(req.user.sub);
    if (refusal) return res.status(refusal.status).json(refusal.body);
    req.notes = service;
    next();
  });

  const handle = operation => async (req, res) => {
    try {
      await operation(req, res);
    } catch (error) {
      const status = STATUS[error.code];
      res.status(status ?? 502).json({ error: status ? error.message : 'The notes service could not complete the request' });
    }
  };

  router.get('/', handle(async (req, res) => res.json({ notes: await req.notes.list(req.query.q) })));
  router.get('/notebooks', handle(async (req, res) => res.json(await req.notes.notebooks())));
  router.post('/notebooks', handle(async (req, res) => {
    const made = await req.notes.createNotebook({ title: req.body?.title });
    res.status(made.created ? 201 : 200).json(made);
  }));
  router.post('/page', handle(async (req, res) => res.json(await req.notes.page(req.body?.url))));
  router.post('/tidy', handle(async (req, res) => res.json(await req.notes.tidy(req.body ?? {}))));
  router.post('/pictures', handle(async (req, res) => res.status(201).json(await req.notes.addPicture(req.body ?? {}))));
  router.post('/pictures/title', handle(async (req, res) => res.json(await req.notes.titleFor(req.body ?? {}))));
  router.get('/pictures/:id', handle(async (req, res) => {
    const { type, data } = await req.notes.picture(req.params.id);
    res.set({ 'Content-Type': type, 'X-Content-Type-Options': 'nosniff' }).send(data);
  }));
  router.get('/:id', handle(async (req, res) => res.json(await req.notes.read(req.params.id))));
  router.post('/', handle(async (req, res) => res.status(201).json(await req.notes.create(req.body ?? {}))));
  router.put('/:id', handle(async (req, res) => res.json(await req.notes.update(req.params.id, req.body ?? {}))));
  router.delete('/:id', handle(async (req, res) => {
    await req.notes.trash(req.params.id);
    res.json({ trashed: true });
  }));

  return router;
}
