import { IReviewNotesSource } from "../../application/ports/IReviewNotesSource.mjs";

const sameTitle = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();

/**
 * Resonance notes through the Notes adapter the host passes in. It uses two
 * calls of that adapter, listNotebooks() and listNotes({ summary: true }), and
 * keeps id, title and created time. A note that has been filed into another
 * notebook is no longer listed here.
 */
export class ResonanceNotesSource extends IReviewNotesSource {
  #adapter;
  #title;

  /** @param {{ adapter: Object, notebookTitle: string }} deps */
  constructor({ adapter, notebookTitle }) {
    super();
    this.#adapter = adapter;
    this.#title = notebookTitle;
  }

  async listNotebookNotes() {
    const notebooks = await this.#adapter.listNotebooks();
    const notebook = (notebooks ?? []).find((item) => sameTitle(item?.title, this.#title));
    if (!notebook) return null;
    const notes = await this.#adapter.listNotes({ summary: true });
    return (notes ?? [])
      .filter((note) => note?.parent_id === notebook.id)
      .map((note) => ({ id: note.id, title: note.title ?? '', createdTime: note.created_time }));
  }

  async existingIds(ids) {
    const wanted = new Set(ids ?? []);
    const notes = (await this.listNotebookNotes()) ?? [];
    return new Set(notes.map((note) => note.id).filter((id) => wanted.has(id)));
  }
}
