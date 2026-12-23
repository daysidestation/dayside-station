import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createNotesRouter } from './notes.mjs';

it('503 names the missing settings but no values', async () => {
  const app = express();
  app.use((req, _res, next) => { req.user = { sub: 'u' }; next(); });
  app.use('/notes', createNotesRouter({ adapter: null, owner: 'o', missing: ['data_api_token'] }));
  const res = await request(app).get('/notes').expect(503);
  expect(res.body.error).toContain('data_api_token');
  expect(res.body.missing).toEqual(['data_api_token']);
});

it('allows only the signed-in Joplin owner to write and forwards only note fields', async () => {
  const id = 'a'.repeat(32);
  const draft = { title: '  Note  ', body: '# Markdown', parent_id: 'b'.repeat(32), permanent: 1 };
  const adapter = {
    updateNote: vi.fn(async (_id, body) => ({ id, ...body })),
    trashNote: vi.fn(),
  };
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    if (req.get('x-test-user')) req.user = { sub: req.get('x-test-user') };
    next();
  });
  app.use('/notes', createNotesRouter({ adapter, owner: 'owner' }));

  await request(app).put('/notes/' + id).send(draft).expect(401);
  await request(app).put('/notes/' + id + '?username=owner').set('x-test-user', 'other').send(draft).expect(403);
  expect(adapter.updateNote).not.toHaveBeenCalled();

  const saved = { title: 'Note', body: draft.body, parent_id: draft.parent_id };
  await request(app).put('/notes/' + id).set('x-test-user', 'owner').send(draft).expect(200, { id, ...saved });
  expect(adapter.updateNote).toHaveBeenCalledWith(id, saved);
  await request(app).delete('/notes/' + id + '?permanent=1').set('x-test-user', 'owner').expect(200, { trashed: true });
  expect(adapter.trashNote).toHaveBeenCalledWith(id);
});

it('serves a person their own notes by the verified sign-in, and nobody else', async () => {
  const mine = { listNotes: vi.fn(async () => [{ id: 'a'.repeat(32) }]) };
  const shared = { listNotes: vi.fn(async () => []) };
  const app = express();
  app.use((req, _res, next) => {
    if (req.get('x-test-user')) req.user = { sub: req.get('x-test-user') };
    next();
  });
  app.use('/notes', createNotesRouter({ adapter: shared, owner: 'owner', personalNotes: (name) => (name === 'me' ? mine : null) }));

  await request(app).get('/notes?username=me').expect(401);
  await request(app).get('/notes?username=me').set('x-test-user', 'other').expect(403);
  expect(mine.listNotes).not.toHaveBeenCalled();
  expect((await request(app).get('/notes').set('x-test-user', 'me').expect(200)).body.notes).toHaveLength(1);
  await request(app).get('/notes').set('x-test-user', 'owner').expect(200, { notes: [] });
});

describe('POST /notes/notebooks', () => {
  const inbox = { id: 'c'.repeat(32), title: 'Inbox', parent_id: '' };
  const mount = adapter => {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      if (req.get('x-test-user')) req.user = { sub: req.get('x-test-user') };
      next();
    });
    app.use('/notes', createNotesRouter({ adapter, owner: 'owner' }));
    return app;
  };

  it('creates a top-level notebook for the signed-in owner only', async () => {
    const adapter = {
      listNotebooks: vi.fn(async () => [{ id: 'd'.repeat(32), title: 'Inbox', parent_id: 'e'.repeat(32) }]),
      createNotebook: vi.fn(async ({ title }) => ({ ...inbox, title, created_time: 1 })),
    };
    const app = mount(adapter);
    await request(app).post('/notes/notebooks').send({ title: 'Inbox' }).expect(401);
    await request(app).post('/notes/notebooks').set('x-test-user', 'other').send({ title: 'Inbox' }).expect(403);
    expect(adapter.createNotebook).not.toHaveBeenCalled();

    const res = await request(app).post('/notes/notebooks').set('x-test-user', 'owner')
      .send({ title: '  Inbox  ', parent_id: 'x' }).expect(201);
    expect(res.body).toEqual({ notebook: inbox, created: true });
    expect(adapter.createNotebook).toHaveBeenCalledWith({ title: 'Inbox' });
  });

  it('reuses an existing top-level notebook of the same title instead of making a second', async () => {
    const adapter = { listNotebooks: vi.fn(async () => [inbox]), createNotebook: vi.fn() };
    const res = await request(mount(adapter)).post('/notes/notebooks').set('x-test-user', 'owner')
      .send({ title: 'Inbox' }).expect(200);
    expect(res.body).toEqual({ notebook: inbox, created: false });
    expect(adapter.createNotebook).not.toHaveBeenCalled();
  });

  it.each([{}, { title: '   ' }, { title: 7 }, { title: 'x'.repeat(201) }])('rejects %j', async body => {
    const adapter = { listNotebooks: vi.fn(), createNotebook: vi.fn() };
    await request(mount(adapter)).post('/notes/notebooks').set('x-test-user', 'owner').send(body).expect(400);
    expect(adapter.createNotebook).not.toHaveBeenCalled();
  });

  it('answers 502 when Joplin refuses', async () => {
    const adapter = { listNotebooks: vi.fn(async () => []), createNotebook: vi.fn(async () => { throw new Error('down'); }) };
    await request(mount(adapter)).post('/notes/notebooks').set('x-test-user', 'owner').send({ title: 'Inbox' }).expect(502);
  });
});

it('serves a person their own notes by the verified sign-in, and nobody else', async () => {
  const mine = { listNotes: vi.fn(async () => [{ id: 'a'.repeat(32) }]) };
  const shared = { listNotes: vi.fn(async () => []) };
  const app = express();
  app.use((req, _res, next) => {
    if (req.get('x-test-user')) req.user = { sub: req.get('x-test-user') };
    next();
  });
  app.use('/notes', createNotesRouter({ adapter: shared, owner: 'owner', personalNotes: (name) => (name === 'me' ? mine : null) }));

  await request(app).get('/notes?username=me').expect(401);
  await request(app).get('/notes?username=me').set('x-test-user', 'other').expect(403);
  expect(mine.listNotes).not.toHaveBeenCalled();
  expect((await request(app).get('/notes').set('x-test-user', 'me').expect(200)).body.notes).toHaveLength(1);
  await request(app).get('/notes').set('x-test-user', 'owner').expect(200, { notes: [] });
});
