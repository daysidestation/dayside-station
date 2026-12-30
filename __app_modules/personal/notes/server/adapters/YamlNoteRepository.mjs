import { randomUUID } from 'node:crypto';
import { INoteRepository } from '../application/ports/INoteRepository.mjs';
import { NoteNotFound, PictureNotFound, newestFirst, toNote, toNoteSummary, toNotebook } from '../domain/Note.mjs';

export const NOTES_PATH = 'notes/notebooks';
const picturePath = (id) => `notes/pictures/${id}`;

// The file keeps its first field names (parent_id, created_time, updated_time,
// source_url) so files written before the port still open. Only this adapter reads them.
const fromRow = ({ id, parent_id, title, body, created_time, updated_time, source_url }) =>
  toNote({ id, notebookId: parent_id, title, body, createdAt: created_time, updatedAt: updated_time, sourceUrl: source_url });
const toRow = ({ id, notebookId, title, body, createdAt, updatedAt, sourceUrl }) =>
  ({ id, parent_id: notebookId ?? '', title, body, created_time: createdAt, updated_time: updatedAt, ...(sourceUrl && { source_url: sourceUrl }) });

/** One person's notes in their own data folder (`users/<id>/notes/notebooks.yml`). */
export class YamlNoteRepository extends INoteRepository {
  #users;
  #username;
  #clock;
  #nextId;

  constructor({ dataService, username, clock = Date.now, nextId = () => randomUUID().replaceAll('-', '') }) {
    super();
    if (!dataService?.user?.readStrict) throw new Error('YamlNoteRepository requires dataService.user');
    if (!/^[a-z0-9][a-z0-9_-]*$/i.test(username ?? '')) throw new Error('YamlNoteRepository requires a username');
    this.#users = dataService.user;
    this.#username = username;
    this.#clock = clock;
    this.#nextId = nextId;
  }

  /** Whether this person keeps notes in files. */
  exists() {
    return this.#users.readStrict(NOTES_PATH, this.#username) !== null;
  }

  describe() { return { notebooks: true }; }

  async listNotebooks() {
    return this.#load().notebooks.map(({ id, parent_id, title }) => toNotebook({ id, title, parentId: parent_id }));
  }

  async createNotebook({ title }) {
    const document = this.#load();
    const row = { id: this.#nextId(), parent_id: '', title };
    this.#save({ ...document, notebooks: [...document.notebooks, row] });
    return toNotebook({ id: row.id, title, parentId: null });
  }

  async listNotes() {
    return this.#load().notes.map(fromRow).sort(newestFirst).map(toNoteSummary);
  }

  async searchNotes(query) {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return this.#load().notes
      .filter((row) => words.every((word) => `${row.title}\n${row.body}`.toLowerCase().includes(word)))
      .map(fromRow).sort(newestFirst).map(toNoteSummary);
  }

  async getNote(id) {
    const row = this.#load().notes.find((item) => item.id === id);
    if (!row) throw new NoteNotFound();
    return fromRow(row);
  }

  async findNote(id) {
    const { notes, trash = [] } = this.#load();
    const row = [...notes, ...trash].find((item) => item.id === id);
    return row ? fromRow(row) : null;
  }

  async createNote({ id = this.#nextId(), title, body, notebookId, sourceUrl }) {
    const document = this.#load();
    const now = this.#clock();
    const note = toNote({ id, title, body, sourceUrl, notebookId, createdAt: now, updatedAt: now });
    this.#save({ ...document, notes: [...document.notes, toRow(note)] });
    return note;
  }

  async updateNote(id, { title, body, notebookId }) {
    const document = this.#load();
    const row = document.notes.find((item) => item.id === id);
    if (!row) throw new NoteNotFound();
    const note = toNote({ ...fromRow(row), title, body, notebookId, updatedAt: this.#clock() });
    this.#save({ ...document, notes: document.notes.map((item) => (item.id === id ? toRow(note) : item)) });
    return note;
  }

  /** Each picture is a file of its own beside the notes, so that they stay small to read. */
  async savePicture({ id, type, data }) {
    if (this.#users.readStrict(picturePath(id), this.#username)) return;
    if (this.#users.writeAtomic(picturePath(id), { type, data: data.toString('base64') }, this.#username) !== true) throw new Error('The picture could not be saved');
  }

  async readPicture(id) {
    const kept = this.#users.readStrict(picturePath(id), this.#username);
    if (!kept?.data) throw new PictureNotFound();
    return { type: kept.type, data: Buffer.from(kept.data, 'base64') };
  }

  async trashNote(id) {
    const document = this.#load();
    const row = document.notes.find((item) => item.id === id);
    if (!row) throw new NoteNotFound();
    this.#save({ ...document, notes: document.notes.filter((item) => item.id !== id), trash: [...(document.trash ?? []), row] });
  }

  #load() {
    const document = this.#users.readStrict(NOTES_PATH, this.#username) ?? {};
    return { ...document, notebooks: document.notebooks ?? [], notes: document.notes ?? [] };
  }

  #save(document) {
    if (this.#users.writeAtomic(NOTES_PATH, document, this.#username) !== true) throw new Error('Notes could not be saved');
  }
}
