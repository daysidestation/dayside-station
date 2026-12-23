import { Router } from 'express';

/**
 * `personalNotes(username)` returns that person's own file notes, or null.
 * Without them, the household's one configured account is used, for its owner only.
 */
export function createNotesRouter({ adapter: shared, owner, missing = [], personalNotes = () => null }) {
  const router = Router();

  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!req.user?.sub) return res.status(401).json({ error: 'Sign in to open Notes' });
    req.notes = personalNotes(req.user.sub);
    if (req.notes) return next();
    if (!shared || !owner) {
      const names = missing.length ? missing : ['data_api_url', 'data_api_token', 'owner'];
      return res.status(503).json({ error: `Notes is not configured: missing ${names.join(', ')} (household auth joplin.yml)`, missing: names });
    }
    if (req.user.sub !== owner) return res.status(403).json({ error: 'This Joplin account belongs to another user' });
    req.notes = shared;
    next();
  });

  router.param('id', (req, res, next, id) => {
    if (!/^[a-f\d]{32}$/i.test(id)) return res.status(400).json({ error: 'Invalid note ID' });
    next();
  });

  const handle = operation => async (req, res) => {
    try {
      await operation(req, res);
    } catch (error) {
      const status = error.status === 404 ? 404 : 502;
      res.status(status).json({ error: status === 404 ? 'Note not found' : 'Joplin could not complete the request' });
    }
  };

  router.get('/', handle(async (req, res) => {
    const { q } = req.query;
    if (q !== undefined && typeof q !== 'string') return res.status(400).json({ error: 'Invalid search query' });
    const notes = q?.trim() ? await req.notes.searchNotes(q.trim(), { summary: true }) : await req.notes.listNotes({ summary: true });
    res.json({ notes });
  }));
  router.get('/notebooks', handle(async (req, res) => res.json({ notebooks: await req.notes.listNotebooks() })));
  // Create a top-level notebook. An existing top-level notebook with the same
  // title is answered instead, so a second "Inbox" is never made.
  router.post('/notebooks', handle(async (req, res) => {
    const { title } = req.body ?? {};
    if (typeof title !== 'string' || !title.trim() || title.trim().length > 200) {
      return res.status(400).json({ error: 'A notebook title is required' });
    }
    const name = title.trim();
    const existing = (await req.notes.listNotebooks()).find(item => !item.parent_id && item.title === name);
    if (existing) return res.json({ notebook: existing, created: false });
    const made = await req.notes.createNotebook({ title: name });
    return res.status(201).json({ notebook: { id: made.id, title: made.title ?? name, parent_id: made.parent_id || '' }, created: true });
  }));
  router.get('/:id', handle(async (req, res) => res.json(await req.notes.getNote(req.params.id))));

  const write = handle(async (req, res) => {
    const { title, body, parent_id } = req.body ?? {};
    if (typeof title !== 'string' || !title.trim() || typeof body !== 'string' ||
        typeof parent_id !== 'string' || !/^[a-f\d]{32}$/i.test(parent_id)) {
      return res.status(400).json({ error: 'A title, Markdown body, and notebook are required' });
    }
    const note = { title: title.trim(), body, parent_id };
    if (req.params.id) return res.json(await req.notes.updateNote(req.params.id, note));
    return res.status(201).json(await req.notes.createNote(note));
  });
  router.post('/', write);
  router.put('/:id', write);
  router.delete('/:id', handle(async (req, res) => {
    await req.notes.trashNote(req.params.id);
    res.json({ trashed: true });
  }));

  return router;
}
