/**
 * The clues already played, per experience and definition. An experience whose
 * manifest declares `capabilities.clue_history` seeds a new session with them.
 */
export class ClueHistory {
  async list(_experienceId, _definitionId) { throw new Error('ClueHistory.list not implemented'); }
  async append(_experienceId, _definitionId, _entry) { throw new Error('ClueHistory.append not implemented'); }
  async replace(_experienceId, _definitionId, _entries) { throw new Error('ClueHistory.replace not implemented'); }
}
