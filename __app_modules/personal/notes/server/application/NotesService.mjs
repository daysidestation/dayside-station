import { InvalidNote, PageUnreadable, isNoteId, webAddress } from '../domain/Note.mjs';

/**
 * What a person may do with their notes. Checks our own rules, then asks the
 * repository. It knows nothing about which service keeps the notes.
 */
export class NotesService {
  #notes;
  #openPage;

  /** `openPage(url)` answers a public page as `{ html }`. */
  constructor({ repository, openPage = async () => { throw new PageUnreadable(); } }) {
    if (!repository) throw new Error('NotesService requires a repository');
    this.#notes = repository;
    this.#openPage = openPage;
  }

  async list(query) {
    if (query !== undefined && typeof query !== 'string') throw new InvalidNote('Invalid search query');
    const words = query?.trim();
    return words ? this.#notes.searchNotes(words) : this.#notes.listNotes();
  }

  async notebooks() {
    const supported = this.#notes.describe().notebooks === true;
    return { notebooks: supported ? await this.#notes.listNotebooks() : [], supported };
  }

  /** An existing top-level notebook of the same title is answered, so a second is never made. */
  async createNotebook({ title } = {}) {
    if (typeof title !== 'string' || !title.trim() || title.trim().length > 200) {
      throw new InvalidNote('A notebook title is required');
    }
    const name = title.trim();
    const existing = (await this.#notes.listNotebooks()).find((item) => !item.parentId && item.title === name);
    if (existing) return { notebook: existing, created: false };
    return { notebook: await this.#notes.createNotebook({ title: name }), created: true };
  }

  async read(id) {
    return this.#notes.getNote(this.#id(id));
  }

  /** A new note may name the web address it came from. It keeps that when it is edited. */
  async create(draft) {
    const { sourceUrl } = draft ?? {};
    const source = webAddress(sourceUrl);
    if (sourceUrl != null && !source) throw new InvalidNote('The source must be a web address');
    return this.#notes.createNote({ ...this.#draft(draft), ...(source && { sourceUrl: source }) });
  }

  /** A public web page, for the person's browser to find the article in. Nothing is kept. */
  async page(url) {
    const address = webAddress(url);
    if (!address) throw new InvalidNote('A web address is required');
    return this.#openPage(address);
  }

  async update(id, draft) {
    return this.#notes.updateNote(this.#id(id), this.#draft(draft));
  }

  async trash(id) {
    await this.#notes.trashNote(this.#id(id));
  }

  #id(id) {
    if (!isNoteId(id)) throw new InvalidNote('Invalid note ID');
    return id;
  }

  #draft({ title, body, notebookId } = {}) {
    const filed = this.#notes.describe().notebooks === true;
    const valid = typeof title === 'string' && title.trim() && typeof body === 'string';
    if (!valid || (filed && !isNoteId(notebookId))) {
      throw new InvalidNote(filed ? 'A title, Markdown body, and notebook are required' : 'A title and Markdown body are required');
    }
    return { title: title.trim(), body, notebookId: filed ? notebookId : null };
  }
}
