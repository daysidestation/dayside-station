import { isNoteKey, noteKey } from '../../shared/noteKey.mjs';
import { InvalidNote, InvalidPicture, MAX_PICTURE_BYTES, NoteIdTaken, PageUnreadable, isNewNoteId, isNoteId, pictureType, webAddress } from '../domain/Note.mjs';

const MAX_TIDY = 50_000;

/**
 * What a person may do with their notes. Checks our own rules, then asks the
 * repository. It knows nothing about which service keeps the notes.
 */
export class NotesService {
  #notes;
  #openPage;
  #titlePicture;
  #tidyText;
  #making = new Map();

  /** `openPage(url)` answers a public page as `{ html }`. `titlePicture({ type, data })` a headline for it, or null.
   * `tidyText(text, { written, only })` answers `{ title, body }`, each null where there is none. */
  constructor({ repository, openPage = async () => { throw new PageUnreadable(); }, titlePicture = async () => null, tidyText = async () => ({ title: null, body: null }) }) {
    if (!repository) throw new Error('NotesService requires a repository');
    this.#notes = repository;
    this.#openPage = openPage;
    this.#titlePicture = titlePicture;
    this.#tidyText = tidyText;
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
    return this.#notes.getNote(await this.#id(id));
  }

  /**
   * A new note may name the web address it came from. It keeps that when it is edited.
   * It may also bring its own ID, so that a sender which never heard the answer can send it again:
   * the first note is answered, from the trash too, and no second one is made. The same ID with
   * other words is a NoteIdTaken.
   */
  async create(draft) {
    const { id, sourceUrl } = draft ?? {};
    if (id !== undefined && !isNewNoteId(id)) throw new InvalidNote('A new note\'s ID is 32 lower-case hexadecimal digits');
    const source = webAddress(sourceUrl);
    if (sourceUrl != null && !source) throw new InvalidNote('The source must be a web address');
    const note = { ...this.#draft(draft), ...(source && { sourceUrl: source }) };
    if (!id) return this.#notes.createNote(note);
    // Two copies of one request can arrive together, so the second waits for the first.
    const before = this.#making.get(id)?.catch(() => null);
    const making = (async () => { await before; return this.#createOnce(id, note); })();
    this.#making.set(id, making);
    try { return await making; } finally { if (this.#making.get(id) === making) this.#making.delete(id); }
  }

  /** A public web page, for the person's browser to find the article in. Nothing is kept. */
  async page(url) {
    const address = webAddress(url);
    if (!address) throw new InvalidNote('A web address is required');
    return this.#openPage(address);
  }

  async update(id, draft) {
    const changed = this.#draft(draft);
    return this.#notes.updateNote(await this.#id(id), changed);
  }

  /** Keeps a picture, sent as base64, for a note that names its ID. The same ID can be sent again. */
  async addPicture({ id, data } = {}) {
    if (!isNewNoteId(id)) throw new InvalidNote('A picture\'s ID is 32 lower-case hexadecimal digits');
    const picture = this.#sent(data);
    await this.#notes.savePicture({ id, ...picture });
    return { id, type: picture.type };
  }

  /** `{ title }` for a picture that is not kept yet, or null for one that says nothing. Nothing is kept here. */
  async titleFor({ data } = {}) {
    return { title: await this.#titlePicture(this.#sent(data)) };
  }

  /** `{ title, body }` for words that are not kept yet: a title, and the same words laid out in Markdown. With `markdown`, they are
   * Markdown already and keep their marks. `only`: 'title' or 'layout', for one of the two. Nothing is kept here. */
  async tidy({ text, markdown = false, only = null } = {}) {
    if (typeof text !== 'string' || !text.trim() || text.length > MAX_TIDY) throw new InvalidNote(`Between 1 and ${MAX_TIDY} characters are required`);
    if (typeof markdown !== 'boolean') throw new InvalidNote('Whether the text is Markdown is true or false');
    if (only !== null && !['title', 'layout'].includes(only)) throw new InvalidNote('Only the title or only the layout can be asked for');
    return this.#tidyText(text.trim(), { written: markdown, only });
  }

  /** `{ type, data }`. What it is comes from its bytes, whatever the store says. */
  async picture(id) {
    if (!isNewNoteId(String(id).toLowerCase())) throw new InvalidNote('Invalid picture ID');
    const { data } = await this.#notes.readPicture(id);
    const type = pictureType(data);
    if (!type) throw new InvalidPicture();
    return { type, data };
  }

  async trash(id) {
    await this.#notes.trashNote(await this.#id(id));
  }

  async #createOnce(id, note) {
    const there = await this.#notes.findNote(id);
    if (!there) return this.#notes.createNote({ ...note, id });
    if (there.title !== note.title || there.body !== note.body || there.sourceUrl !== (note.sourceUrl ?? null)) throw new NoteIdTaken();
    return there;
  }

  #sent(data) {
    const bytes = typeof data === 'string' && data.length <= MAX_PICTURE_BYTES * 1.4 ? Buffer.from(data, 'base64') : null;
    const type = pictureType(bytes);
    if (!type || bytes.length > MAX_PICTURE_BYTES) throw new InvalidPicture();
    return { type, data: bytes };
  }

  /** A note's ID, or its short key. */
  async #id(id) {
    if (!isNoteId(id)) throw new InvalidNote('Invalid note ID');
    if (!isNoteKey(id)) return id;
    const all = await this.#notes.listNotes();
    return (all.find(note => note.id === id) ?? all.find(note => noteKey(note.id) === id))?.id ?? id;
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
