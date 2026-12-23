import { randomUUID } from 'node:crypto';

export const NOTES_PATH = 'notes/notebooks';

const notFound = () => Object.assign(new Error('Note not found'), { status: 404 });
const newestFirst = (a, b) => b.updated_time - a.updated_time || a.id.localeCompare(b.id);
const summaryOf = ({ id, parent_id, title, created_time, updated_time }) => ({ id, parent_id, title, created_time, updated_time });

/**
 * One person's notes in their own data folder (`users/<id>/notes/notebooks.yml`).
 * Answers the same calls as the Joplin adapter, so the Notes screen needs no other server.
 */
export class YamlNotesAdapter {
  #users;
  #username;
  #clock;
  #nextId;

  constructor({ dataService, username, clock = Date.now, nextId = () => randomUUID().replaceAll('-', '') }) {
    if (!dataService?.user?.readStrict) throw new Error('YamlNotesAdapter requires dataService.user');
    if (!/^[a-z0-9][a-z0-9_-]*$/i.test(username ?? '')) throw new Error('YamlNotesAdapter requires a username');
    this.#users = dataService.user;
    this.#username = username;
    this.#clock = clock;
    this.#nextId = nextId;
  }

  /** Whether this person keeps notes in files. */
  exists() {
    return this.#users.readStrict(NOTES_PATH, this.#username) !== null;
  }

  async listNotebooks() {
    return this.#load().notebooks.map(({ id, parent_id = '', title }) => ({ id, parent_id, title }));
  }

  async createNotebook({ title }) {
    const document = this.#load();
    const notebook = { id: this.#nextId(), parent_id: '', title };
    this.#save({ ...document, notebooks: [...document.notebooks, notebook] });
    return notebook;
  }

  async listNotes({ summary = false } = {}) {
    return this.#present(this.#load().notes, summary);
  }

  async searchNotes(query, { summary = false } = {}) {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const found = this.#load().notes.filter((note) => {
      const text = `${note.title}\n${note.body}`.toLowerCase();
      return words.every((word) => text.includes(word));
    });
    return this.#present(found, summary);
  }

  async getNote(id) {
    const note = this.#load().notes.find((row) => row.id === id);
    if (!note) throw notFound();
    return { ...summaryOf(note), body: note.body, source_url: note.source_url ?? '' };
  }

  async createNote({ title, body, parent_id }) {
    const document = this.#load();
    const now = this.#clock();
    const note = { id: this.#nextId(), parent_id, title, body, created_time: now, updated_time: now };
    this.#save({ ...document, notes: [...document.notes, note] });
    return note;
  }

  async updateNote(id, { title, body, parent_id }) {
    const document = this.#load();
    const before = document.notes.find((row) => row.id === id);
    if (!before) throw notFound();
    const { created_time, source_url } = before;
    const note = { id, parent_id, title, body, created_time, updated_time: this.#clock(), ...(source_url && { source_url }) };
    this.#save({ ...document, notes: document.notes.map((row) => (row.id === id ? note : row)) });
    return note;
  }

  async trashNote(id) {
    const document = this.#load();
    const note = document.notes.find((row) => row.id === id);
    if (!note) throw notFound();
    this.#save({ ...document, notes: document.notes.filter((row) => row.id !== id), trash: [...(document.trash ?? []), note] });
  }

  #present(notes, summary) {
    return [...notes].sort(newestFirst).map((note) => (summary ? summaryOf(note) : { ...summaryOf(note), body: note.body }));
  }

  #load() {
    const document = this.#users.readStrict(NOTES_PATH, this.#username) ?? {};
    return { ...document, notebooks: document.notebooks ?? [], notes: document.notes ?? [] };
  }

  #save(document) {
    if (this.#users.writeAtomic(NOTES_PATH, document, this.#username) !== true) throw new Error('Notes could not be saved');
  }
}
