/**
 * Resonance notes, as Review sees them: the notes of one notebook, by id,
 * title and created time. A note body is never read through this port.
 */
export class IReviewNotesSource {
  /**
   * @returns {Promise<Array<{ id: string, title: string, createdTime: number }>|null>}
   *   the notes of the notebook, or null when the notebook does not exist
   */
  async listNotebookNotes() { throw new Error('Not implemented'); }
  /**
   * @param {string[]} ids
   * @returns {Promise<Set<string>>} the ids that are still notes of the notebook
   */
  async existingIds(ids) { throw new Error('Not implemented'); }
}
