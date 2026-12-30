/**
 * What every INoteRepository must do, whichever service keeps the notes.
 * Each rule takes `make()`, which builds a new, empty repository.
 */
import assert from 'node:assert/strict';
import { isNoteId } from '../../../domain/Note.mjs';
import { NotesService } from '../../NotesService.mjs';

const NOTE_KEYS = ['body', 'createdAt', 'id', 'labels', 'notebookId', 'sourceUrl', 'title', 'updatedAt'];
const SUMMARY_KEYS = ['createdAt', 'id', 'labels', 'notebookId', 'title', 'updatedAt'];
const NOTEBOOK_KEYS = ['id', 'parentId', 'title'];
const keys = (value) => Object.keys(value).sort();

/** A notebook to file a note in, or null when the store has no notebooks. */
async function shelf(notes, title = 'Inbox') {
  return notes.describe().notebooks ? (await notes.createNotebook({ title })).id : null;
}
const missing = (promise) => assert.rejects(promise, (error) => error.code === 'note_not_found');

export const noteRepositoryContract = {
  'says whether it has notebooks': async (make) => {
    assert.equal(typeof make().describe().notebooks, 'boolean');
  },

  'starts empty': async (make) => {
    const notes = make();
    assert.deepEqual(await notes.listNotes(), []);
    assert.deepEqual(await notes.listNotebooks(), []);
  },

  'a saved note comes back whole, in our field names only': async (make) => {
    const notes = make();
    const notebookId = await shelf(notes);
    const made = await notes.createNote({ title: 'Rope', body: 'Two **knots**', notebookId });
    assert.deepEqual(keys(made), NOTE_KEYS);
    assert.equal(typeof made.id, 'string');
    assert.ok(made.id.length > 0);
    const read = await notes.getNote(made.id);
    assert.deepEqual(keys(read), NOTE_KEYS);
    assert.deepEqual({ ...read }, { ...made });
    assert.equal(read.title, 'Rope');
    assert.equal(read.body, 'Two **knots**');
    assert.equal(read.notebookId, notebookId);
    assert.equal(read.sourceUrl, null);
    assert.deepEqual(read.labels, []);
    assert.ok(Number.isFinite(read.createdAt) && Number.isFinite(read.updatedAt));
  },

  'a note keeps the web address it came from, also after a change': async (make) => {
    const notes = make();
    const notebookId = await shelf(notes);
    const sourceUrl = 'https://example.org/knots';
    const { id } = await notes.createNote({ title: 'Rope', body: 'x', notebookId, sourceUrl });
    assert.equal((await notes.getNote(id)).sourceUrl, sourceUrl);
    await notes.updateNote(id, { title: 'Rope', body: 'y', notebookId });
    assert.equal((await notes.getNote(id)).sourceUrl, sourceUrl);
  },

  'the list holds summaries without the text, newest change first': async (make) => {
    const notes = make();
    const notebookId = await shelf(notes);
    const first = await notes.createNote({ title: 'First', body: 'a', notebookId });
    const second = await notes.createNote({ title: 'Second', body: 'b', notebookId });
    await notes.updateNote(first.id, { title: 'First again', body: 'a', notebookId });
    const list = await notes.listNotes();
    assert.deepEqual(list.map((note) => note.id), [first.id, second.id]);
    for (const note of list) assert.deepEqual(keys(note), SUMMARY_KEYS);
    assert.equal(list[0].title, 'First again');
  },

  'an ID taken from a list opens, changes and trashes that note': async (make) => {
    const service = new NotesService({ repository: make() });
    const { supported } = await service.notebooks();
    if (supported) await service.createNotebook({ title: 'Inbox' });
    const [book] = (await service.notebooks()).notebooks;
    if (supported) assert.ok(isNoteId(book.id), `${book.id} is outside the ID alphabet`);
    await service.create({ title: 'Rope', body: 'x', notebookId: book?.id });
    const [{ id }] = await service.list();
    assert.equal((await service.list('rope'))[0].id, id);
    assert.equal((await service.read(id)).id, id);
    assert.equal((await service.update(id, { title: 'Rope', body: 'y', notebookId: book?.id })).id, id);
    await service.trash(id);
    assert.deepEqual(await service.list(), []);
  },

  'a note that brings its own ID keeps it, and sending it again makes no second one': async (make) => {
    const notes = make();
    const service = new NotesService({ repository: notes });
    const id = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
    const draft = { id, title: 'Rope', body: 'Two knots', notebookId: await shelf(notes) };
    assert.equal(await notes.findNote(id), null);
    const [first, second] = await Promise.all([service.create(draft), service.create(draft)]);
    assert.equal(first.id, id);
    assert.deepEqual({ ...second }, { ...first });
    assert.equal((await notes.listNotes()).length, 1);
    await assert.rejects(service.create({ ...draft, body: 'Three knots' }), (error) => error.code === 'note_id_taken');
    assert.equal((await notes.getNote(id)).body, 'Two knots');
    for (const bad of ['1', id.toUpperCase(), 7, null]) await assert.rejects(service.create({ ...draft, id: bad }), (error) => error.code === 'invalid_note');
    // Thrown away before the sender asked again: it does not come back.
    await notes.trashNote(id);
    assert.equal((await service.create(draft)).id, id);
    assert.deepEqual(await notes.listNotes(), []);
  },

  'search finds a note by words in its title or text': async (make) => {
    const notes = make();
    const notebookId = await shelf(notes);
    const rope = await notes.createNote({ title: 'Rope', body: 'Two knots', notebookId });
    await notes.createNote({ title: 'Sail', body: 'Blue', notebookId });
    const found = await notes.searchNotes('knots');
    assert.deepEqual(found.map((note) => note.id), [rope.id]);
    assert.deepEqual(keys(found[0]), SUMMARY_KEYS);
    assert.deepEqual(await notes.searchNotes('anchor'), []);
  },

  'a change keeps the ID and the first time, and moves the later time on': async (make) => {
    const notes = make();
    const notebookId = await shelf(notes);
    const made = await notes.createNote({ title: 'Rope', body: 'Two knots', notebookId });
    const changed = await notes.updateNote(made.id, { title: 'Rope', body: 'Three knots', notebookId });
    assert.deepEqual(keys(changed), NOTE_KEYS);
    assert.equal(changed.id, made.id);
    assert.equal(changed.createdAt, made.createdAt);
    assert.ok(changed.updatedAt > made.updatedAt);
    assert.equal((await notes.getNote(made.id)).body, 'Three knots');
  },

  'a trashed note is gone from the list and cannot be opened': async (make) => {
    const notes = make();
    const made = await notes.createNote({ title: 'Rope', body: 'x', notebookId: await shelf(notes) });
    await notes.trashNote(made.id);
    assert.deepEqual(await notes.listNotes(), []);
    await missing(notes.getNote(made.id));
  },

  'a note that is not there is a NoteNotFound': async (make) => {
    const notes = make();
    const draft = { title: 'Rope', body: 'x', notebookId: await shelf(notes) };
    await missing(notes.getNote('nothing-here'));
    await missing(notes.updateNote('nothing-here', draft));
    await missing(notes.trashNote('nothing-here'));
  },

  'a picture comes back byte for byte, and the same ID again changes nothing': async (make) => {
    const notes = make();
    const id = 'c'.repeat(32), data = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 255, 10, 13]);
    await notes.savePicture({ id, type: 'image/png', data });
    await notes.savePicture({ id, type: 'image/png', data: Buffer.from('other') });
    const kept = await notes.readPicture(id);
    assert.equal(kept.type, 'image/png');
    assert.ok(Buffer.isBuffer(kept.data) && kept.data.equals(data));
    await assert.rejects(notes.readPicture('d'.repeat(32)), (error) => error.code === 'picture_not_found');
  },

  'notebooks, where there are any, are listed in our field names': async (make) => {
    const notes = make();
    if (!notes.describe().notebooks) return;
    const made = await notes.createNotebook({ title: 'Inbox' });
    assert.deepEqual(keys(made), NOTEBOOK_KEYS);
    assert.equal(made.title, 'Inbox');
    assert.equal(made.parentId, null);
    assert.deepEqual((await notes.listNotebooks()).map((book) => ({ ...book })), [{ ...made }]);
  },

  'a store without notebooks files nothing and refuses to make one': async (make) => {
    const notes = make();
    if (notes.describe().notebooks) return;
    assert.deepEqual(await notes.listNotebooks(), []);
    await assert.rejects(notes.createNotebook({ title: 'Inbox' }), (error) => error.code === 'notebooks_unavailable');
    const made = await notes.createNote({ title: 'Rope', body: 'x', notebookId: null });
    assert.equal(made.notebookId, null);
  },
};
