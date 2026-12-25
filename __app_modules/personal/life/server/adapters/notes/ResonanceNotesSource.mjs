import { IReviewNotesSource } from "../../application/ports/IReviewNotesSource.mjs";

const sameTitle = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();

/**
 * Resonance notes through the Notes repository the host passes in. It uses two
 * of its calls, listNotebooks() and listNotes(), and keeps id, title and
 * created time. A note that has been filed into another
 * notebook is no longer listed here.
 */
export class ResonanceNotesSource extends IReviewNotesSource {
  #notes;
  #title;

  /** @param {{ repository: Object, notebookTitle: string }} deps */
  constructor({ repository, notebookTitle }) {
    super();
    this.#notes = repository;
    this.#title = notebookTitle;
  }

  async listNotebookNotes() {
    const notebooks = await this.#notes.listNotebooks();
    const notebook = (notebooks ?? []).find((item) => sameTitle(item?.title, this.#title));
    if (!notebook) return null;
    const notes = await this.#notes.listNotes();
    return (notes ?? [])
      .filter((note) => note?.notebookId === notebook.id)
      .map((note) => ({ id: note.id, title: note.title ?? '', createdTime: note.createdAt }));
  }

  async existingIds(ids) {
    const wanted = new Set(ids ?? []);
    const notes = (await this.listNotebookNotes()) ?? [];
    return new Set(notes.map((note) => note.id).filter((id) => wanted.has(id)));
  }
}
