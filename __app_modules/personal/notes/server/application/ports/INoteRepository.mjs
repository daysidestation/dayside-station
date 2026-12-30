/**
 * One person's notes, wherever they are kept.
 *
 * Notes and notebooks are the shapes in domain/Note.mjs. An adapter maps its
 * service's own field names to them and never passes its own names through.
 * A note or notebook ID is 1 to 128 letters, digits, underscores or hyphens
 * (`isNoteId`); any other ID is refused before it reaches the repository. An
 * adapter whose service uses other characters encodes them both ways, so an ID
 * from a list always opens the note.
 * A missing note is a NoteNotFound. Any other failure may be any Error.
 * The shared rules every adapter must meet are in tests/INoteRepository.contract.mjs.
 */
export class INoteRepository {
  /** What this store has: `{ notebooks: boolean }`. */
  describe() { throw new Error('INoteRepository.describe not implemented'); }
  /** Every notebook. Empty when the store has none. */
  async listNotebooks() { throw new Error('INoteRepository.listNotebooks not implemented'); }
  /** Adds a top-level notebook. NotebooksUnavailable when the store has none. */
  async createNotebook(_notebook) { throw new Error('INoteRepository.createNotebook not implemented'); }
  /** Note summaries, newest change first. */
  async listNotes() { throw new Error('INoteRepository.listNotes not implemented'); }
  /** Summaries of the notes that match the words. */
  async searchNotes(_query) { throw new Error('INoteRepository.searchNotes not implemented'); }
  async getNote(_id) { throw new Error('INoteRepository.getNote not implemented'); }
  /** The note with this ID wherever it is, in the trash too, or null. */
  async findNote(_id) { throw new Error('INoteRepository.findNote not implemented'); }
  /** `{ id?, title, body, notebookId, sourceUrl? }` in, the saved note out. An `id` is new and is kept. */
  async createNote(_draft) { throw new Error('INoteRepository.createNote not implemented'); }
  async updateNote(_id, _draft) { throw new Error('INoteRepository.updateNote not implemented'); }
  /** Keeps `{ id, type, data }`, a picture for a note's body. The same `id` again changes nothing. */
  async savePicture(_picture) { throw new Error('INoteRepository.savePicture not implemented'); }
  /** `{ type, data }`. PictureNotFound when there is none. */
  async readPicture(_id) { throw new Error('INoteRepository.readPicture not implemented'); }
  /** Moves a note to the trash. It is never destroyed here. */
  async trashNote(_id) { throw new Error('INoteRepository.trashNote not implemented'); }
}
