import { INoteRepository } from '../application/ports/INoteRepository.mjs';
import { NoteNotFound, NotebooksUnavailable, PictureNotFound, newestFirst, toNote, toNoteSummary, toNotebook } from '../domain/Note.mjs';

/**
 * Notes held in memory, for tests and for trying a screen with no service.
 * `notebooks: false` gives a store that files nothing in notebooks. IDs are
 * counting numbers, the way many services number their records.
 */
export class InMemoryNoteRepository extends INoteRepository {
  #notebooks;
  #books = [];
  #notes = [];
  #trash = [];
  #pictures = new Map();
  #clock;
  #last = 0;

  constructor({ notebooks = true, clock = Date.now } = {}) {
    super();
    this.#notebooks = notebooks;
    this.#clock = clock;
  }

  describe() { return { notebooks: this.#notebooks }; }

  async listNotebooks() { return [...this.#books]; }

  async createNotebook({ title }) {
    if (!this.#notebooks) throw new NotebooksUnavailable();
    const notebook = toNotebook({ id: this.#nextId(), title, parentId: null });
    this.#books.push(notebook);
    return notebook;
  }

  async listNotes() { return [...this.#notes].sort(newestFirst).map(toNoteSummary); }

  async searchNotes(query) {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return this.#notes
      .filter((note) => words.every((word) => `${note.title}\n${note.body}`.toLowerCase().includes(word)))
      .sort(newestFirst).map(toNoteSummary);
  }

  async getNote(id) { return this.#find(id); }

  async findNote(id) { return [...this.#notes, ...this.#trash].find((note) => note.id === id) ?? null; }

  async createNote({ id = this.#nextId(), title, body, notebookId, sourceUrl }) {
    const now = this.#clock();
    const note = toNote({ id, title, body, sourceUrl, notebookId: this.#notebooks ? notebookId : null, createdAt: now, updatedAt: now });
    this.#notes.push(note);
    return note;
  }

  async updateNote(id, { title, body, notebookId }) {
    const before = this.#find(id);
    const note = toNote({ ...before, title, body, notebookId: this.#notebooks ? notebookId : null, updatedAt: this.#clock() });
    this.#notes = this.#notes.map((row) => (row.id === id ? note : row));
    return note;
  }

  async savePicture({ id, type, data }) { if (!this.#pictures.has(id)) this.#pictures.set(id, { type, data }); }

  async readPicture(id) {
    const picture = this.#pictures.get(id);
    if (!picture) throw new PictureNotFound();
    return picture;
  }

  async trashNote(id) {
    const note = this.#find(id);
    this.#notes = this.#notes.filter((row) => row.id !== id);
    this.#trash.push(note);
  }

  #find(id) {
    const note = this.#notes.find((row) => row.id === id);
    if (!note) throw new NoteNotFound();
    return note;
  }

  #nextId() { this.#last += 1; return String(this.#last); }
}
