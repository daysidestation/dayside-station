import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createNotesRouter } from './notes.mjs';
import { createNotesAccess } from '../../../../../__app_modules/personal/notes/server/composition.mjs';
import { InMemoryNoteRepository } from '../../../../../__app_modules/personal/notes/server/adapters/InMemoryNoteRepository.mjs';

function mount(access) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    if (req.get('x-test-user')) req.user = { sub: req.get('x-test-user') };
    next();
  });
  app.use('/notes', createNotesRouter({ notesFor: createNotesAccess(access) }));
  return app;
}
const as = (app, user = 'owner') => ({
  get: (path) => request(app).get(path).set('x-test-user', user),
  post: (path, body) => request(app).post(path).set('x-test-user', user).send(body),
  put: (path, body) => request(app).put(path).set('x-test-user', user).send(body),
  delete: (path) => request(app).delete(path).set('x-test-user', user),
});

it('503 names the missing settings but no values', async () => {
  const res = await as(mount({ owner: 'o', missing: ['data_api_token'] }), 'u').get('/notes').expect(503);
  expect(res.body.error).toContain('data_api_token');
  expect(res.body.missing).toEqual(['data_api_token']);
});

it('allows only the signed-in owner of the connected account to write, and saves only note fields', async () => {
  const shared = new InMemoryNoteRepository();
  const notebookId = (await shared.createNotebook({ title: 'Home' })).id;
  const { id } = await shared.createNote({ title: 'Old', body: '', notebookId });
  const update = vi.spyOn(shared, 'updateNote');
  const app = mount({ shared, owner: 'owner' });
  const draft = { title: '  Note  ', body: '# Markdown', notebookId, permanent: 1 };

  await request(app).put('/notes/' + id).send(draft).expect(401);
  const refused = await as(app, 'other').put('/notes/' + id + '?username=owner', draft).expect(403);
  expect(refused.body).toEqual({ error: 'These notes belong to another user' });
  expect(update).not.toHaveBeenCalled();

  const saved = (await as(app).put('/notes/' + id, draft).expect(200)).body;
  expect(saved).toMatchObject({ id, title: 'Note', body: '# Markdown', notebookId });
  expect(update).toHaveBeenCalledWith(id, { title: 'Note', body: '# Markdown', notebookId });
  await as(app).delete('/notes/' + id + '?permanent=1').expect(200, { trashed: true });
  await as(app).get('/notes/' + id).expect(404, { error: 'Note not found' });
});

it('serves a person their own notes by the verified sign-in, and nobody else', async () => {
  const mine = new InMemoryNoteRepository({ notebooks: false });
  await mine.createNote({ title: 'Mine', body: '', notebookId: null });
  const app = mount({ shared: new InMemoryNoteRepository(), owner: 'owner', personal: (name) => (name === 'me' ? mine : null) });

  await request(app).get('/notes?username=me').expect(401);
  await as(app, 'other').get('/notes?username=me').expect(403);
  expect((await as(app, 'me').get('/notes').expect(200)).body.notes.map((note) => note.title)).toEqual(['Mine']);
  await as(app).get('/notes').expect(200, { notes: [] });
});

it('takes whatever ID shape the notes service uses, and refuses one that could not be an ID', async () => {
  const mine = new InMemoryNoteRepository({ notebooks: false });
  const app = mount({ personal: () => mine });
  const made = (await as(app).post('/notes', { title: 'Rope', body: 'Two knots' }).expect(201)).body;
  expect(made).toMatchObject({ id: '1', notebookId: null });
  await as(app).get('/notes/1').expect(200);
  await as(app).get('/notes/' + 'a'.repeat(32)).expect(404);
  await as(app).get('/notes/not%20an%20id').expect(400, { error: 'Invalid note ID' });
  await as(app).get('/notes?q=a&q=b').expect(400, { error: 'Invalid search query' });
});

describe('a notes service without notebooks', () => {
  const app = () => mount({ personal: () => new InMemoryNoteRepository({ notebooks: false }) });

  it('says so, and saves a note with a title and text alone', async () => {
    const mounted = app();
    await as(mounted).get('/notes/notebooks').expect(200, { notebooks: [], supported: false });
    await as(mounted).post('/notes', { title: 'Rope' }).expect(400, { error: 'A title and Markdown body are required' });
  });

  it('answers 409 when asked to make a notebook', async () => {
    await as(app()).post('/notes/notebooks', { title: 'Inbox' }).expect(409, { error: 'These notes have no notebooks' });
  });
});

describe('a notes service with notebooks', () => {
  it('requires a notebook for a note', async () => {
    const app = mount({ shared: new InMemoryNoteRepository(), owner: 'owner' });
    await as(app).post('/notes', { title: 'Rope', body: '' }).expect(400, { error: 'A title, Markdown body, and notebook are required' });
  });

  it('creates a top-level notebook for the signed-in owner only', async () => {
    const shared = new InMemoryNoteRepository();
    const create = vi.spyOn(shared, 'createNotebook');
    const app = mount({ shared, owner: 'owner' });
    await request(app).post('/notes/notebooks').send({ title: 'Inbox' }).expect(401);
    await as(app, 'other').post('/notes/notebooks', { title: 'Inbox' }).expect(403);
    expect(create).not.toHaveBeenCalled();

    const res = await as(app).post('/notes/notebooks', { title: '  Inbox  ', parentId: 'x' }).expect(201);
    expect(res.body).toEqual({ notebook: { id: '1', title: 'Inbox', parentId: null }, created: true });
    expect(create).toHaveBeenCalledWith({ title: 'Inbox' });
    await as(app).get('/notes/notebooks').expect(200, { notebooks: [res.body.notebook], supported: true });
  });

  it('reuses an existing top-level notebook of the same title instead of making a second', async () => {
    const shared = new InMemoryNoteRepository();
    const inbox = await shared.createNotebook({ title: 'Inbox' });
    const create = vi.spyOn(shared, 'createNotebook');
    const res = await as(mount({ shared, owner: 'owner' })).post('/notes/notebooks', { title: 'Inbox' }).expect(200);
    expect(res.body).toEqual({ notebook: inbox, created: false });
    expect(create).not.toHaveBeenCalled();
  });

  it.each([{}, { title: '   ' }, { title: 7 }, { title: 'x'.repeat(201) }])('rejects %j', async body => {
    const shared = new InMemoryNoteRepository();
    const create = vi.spyOn(shared, 'createNotebook');
    await as(mount({ shared, owner: 'owner' })).post('/notes/notebooks', body).expect(400);
    expect(create).not.toHaveBeenCalled();
  });

  it('answers 502 without naming the service when it fails', async () => {
    const shared = new InMemoryNoteRepository();
    vi.spyOn(shared, 'createNotebook').mockRejectedValue(new Error('Some Vendor API returned HTTP 500'));
    await as(mount({ shared, owner: 'owner' })).post('/notes/notebooks', { title: 'Inbox' })
      .expect(502, { error: 'The notes service could not complete the request' });
  });
});

it('keeps the web address a note came from, also when the note is edited', async () => {
  const mine = new InMemoryNoteRepository({ notebooks: false });
  const app = mount({ personal: () => mine });
  const { id, sourceUrl } = (await as(app).post('/notes', { title: 'Bees', body: 'x', sourceUrl: 'https://example.org/bees' }).expect(201)).body;
  expect(sourceUrl).toBe('https://example.org/bees');
  expect((await as(app).put('/notes/' + id, { title: 'Bees', body: 'y', sourceUrl: 'https://other.example/' }).expect(200)).body).toMatchObject({ body: 'y', sourceUrl });
  for (const bad of ['javascript:alert(1)', 'https://a:b@example.org/', 7])
    await as(app).post('/notes', { title: 'Bees', body: 'x', sourceUrl: bad }).expect(400, { error: 'The source must be a web address' });
});

it('opens a public page for the signed-in person, and keeps nothing', async () => {
  const mine = new InMemoryNoteRepository({ notebooks: false });
  const openPage = vi.fn(async () => ({ html: '<p>Bees</p>' }));
  const app = mount({ personal: () => mine, openPage });
  await request(app).post('/notes/page').send({ url: 'https://example.org/bees' }).expect(401);
  await as(app).post('/notes/page', { url: 'file:///etc/passwd' }).expect(400, { error: 'A web address is required' });
  expect(openPage).not.toHaveBeenCalled();
  await as(app).post('/notes/page', { url: 'https://example.org/bees' }).expect(200, { html: '<p>Bees</p>' });
  expect(await mine.listNotes()).toEqual([]);
  await as(mount({ personal: () => mine })).post('/notes/page', { url: 'http://127.0.0.1/' }).expect(422, { error: 'That page could not be opened' });
});

it('takes an ID from the sender, for one note, and says nothing about anybody else\'s', async () => {
  const [mine, theirs] = [new InMemoryNoteRepository({ notebooks: false }), new InMemoryNoteRepository({ notebooks: false })];
  const app = mount({ shared: null, owner: 'owner', personal: (name) => ({ me: mine, them: theirs })[name] ?? null });
  const draft = { id: 'a1b2c3d4e5f60718293a4b5c6d7e8f90', title: 'Rope', body: 'Two knots' };
  const first = (await as(app, 'them').post('/notes', draft).expect(201)).body;
  expect((await as(app, 'them').post('/notes', draft).expect(201)).body).toEqual(first);
  await as(app, 'them').post('/notes', { ...draft, body: 'Other' }).expect(409, { error: 'Another of your notes has this ID' });
  // The same ID is free to me, whatever they keep under it.
  expect((await as(app, 'me').post('/notes', { ...draft, body: 'Mine' }).expect(201)).body.body).toBe('Mine');
  await as(app, 'me').post('/notes', { ...draft, id: '../x' }).expect(400);
  expect([await mine.listNotes(), await theirs.listNotes()].map((list) => list.length)).toEqual([1, 1]);
});

describe('a text that is about to be saved', () => {
  it('gets a title and a layout without being kept', async () => {
    const mine = new InMemoryNoteRepository();
    const app = mount({ personal: () => mine, tidyText: async text => ({ title: 'Eggs', body: `- ${text}` }) });
    await request(app).post('/notes/tidy').send({ text: '2 eggs' }).expect(401);
    await as(app).post('/notes/tidy', { text: ' 2 eggs\n' }).expect(200, { title: 'Eggs', body: '- 2 eggs' });
    await as(app).post('/notes/tidy', {}).expect(400);
    await as(app).post('/notes/tidy', { text: 'x'.repeat(50_001) }).expect(400);
    await as(mount({ personal: () => mine })).post('/notes/tidy', { text: '2 eggs' }).expect(200, { title: null, body: null });
    expect(await mine.listNotes()).toEqual([]);
  });
});

describe('a note by its short key', () => {
  it('opens, changes and is thrown away', async () => {
    const mine = new InMemoryNoteRepository({ notebooks: [{ id: 'inbox', title: 'Inbox' }] });
    const app = mount({ personal: () => mine }), id = '0123456789abcdef0123456789abcdef', at = '/notes/ASNFZ4mrze';
    await as(app).post('/notes', { id, title: 'Eggs', body: 'Two', notebookId: 'inbox' }).expect(201);
    expect((await as(app).get(at).expect(200)).body.id).toBe(id);
    expect((await as(app).put(at, { title: 'Eggs', body: 'Three', notebookId: 'inbox' }).expect(200)).body).toMatchObject({ id, body: 'Three' });
    await as(app).delete(at).expect(200);
    await as(app).get(at).expect(404);
    await as(app).get('/notes/AAAAAAAAAA').expect(404);
  });
});

describe('a picture in a note', () => {
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jp9sAAAAASUVORK5CYII=';
  const id = 'c'.repeat(32);

  it('is kept once and shown to its owner only', async () => {
    const app = mount({ shared: new InMemoryNoteRepository(), owner: 'owner' });
    await request(app).post('/notes/pictures').send({ id, data: png }).expect(401);
    await as(app, 'other').post('/notes/pictures', { id, data: png }).expect(403);
    for (let sent = 0; sent < 2; sent += 1) await as(app).post('/notes/pictures', { id, data: png }).expect(201, { id, type: 'image/png' });
    const shown = await as(app).get('/notes/pictures/' + id).expect(200).expect('Content-Type', 'image/png').expect('X-Content-Type-Options', 'nosniff');
    expect(shown.body.toString('base64')).toBe(png);
    await as(app, 'other').get('/notes/pictures/' + id).expect(403);
    await as(app).get('/notes/pictures/' + 'd'.repeat(32)).expect(404, { error: 'Picture not found' });
  });

  it('gets a headline without being kept', async () => {
    const titlePicture = async ({ type, data }) => `${type} ${data.length}`;
    const mine = new InMemoryNoteRepository();
    const app = mount({ personal: () => mine, titlePicture });
    await request(app).post('/notes/pictures/title').send({ data: png }).expect(401);
    await as(app).post('/notes/pictures/title', { data: png }).expect(200, { title: 'image/png 68' });
    await as(app).post('/notes/pictures/title', { data: 'PHN2Zy8+' }).expect(415);
    await as(mount({ personal: () => mine })).post('/notes/pictures/title', { data: png }).expect(200, { title: null });
  });

  it('is a picture by its bytes, never by what is said of it', async () => {
    const mine = new InMemoryNoteRepository();
    const app = mount({ personal: () => mine });
    const refused = { error: 'This is not a picture that Notes can keep' };
    for (const data of ['<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>', '<html>', ''].map((words) => Buffer.from(words).toString('base64')).concat([undefined, 7]))
      await as(app).post('/notes/pictures', { id, data }).expect(415, refused);
    await as(app).post('/notes/pictures', { id: 'x', data: png }).expect(400);
    // An attachment another client put there.
    await mine.savePicture({ id, type: 'image/png', data: Buffer.from('<html>') });
    await as(app).get('/notes/pictures/' + id).expect(415, refused);
  });
});
