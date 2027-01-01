/** Persistence port for game config, ladder progress, records, and archives. */
export class IPianoGameRepository {
  readConfig(_gameId, _userId) { throw new Error('readConfig not implemented'); }
  writeConfig(_gameId, _userId, _config) { throw new Error('writeConfig not implemented'); }
  readProgress(_gameId, _userId, _options = {}) { throw new Error('readProgress not implemented'); }
  writeProgress(_gameId, _userId, _progress) { throw new Error('writeProgress not implemented'); }
  /** A retry resolves true and calls options.onReplay(original) with the stored game, including its server study date. */
  async saveRecord(_gameId, _userId, _record, _options = {}) { throw new Error('saveRecord not implemented'); }
  /** An archive replay is scoped to the player, game and archive day. */
  async saveArchive(_gameId, _userSegment, _record, _options = {}) { throw new Error('saveArchive not implemented'); }
  readGames(_gameId, _userIds, _window) { throw new Error('readGames not implemented'); }
  readRivalry(_gameId, _userId) { throw new Error('readRivalry not implemented'); }
  writeRivalry(_gameId, _userId, _memory) { throw new Error('writeRivalry not implemented'); }
  readResumeSlot(_gameId, _userId) { throw new Error('readResumeSlot not implemented'); }
  writeResumeSlot(_gameId, _userId, _slot) { throw new Error('writeResumeSlot not implemented'); }
}
