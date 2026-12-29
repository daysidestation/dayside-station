/**
 * ISessionDatastore - Port interface for session persistence
 */

export class ISessionDatastore {
  /** Strict native receipt lookup. Only a missing session returns null. */
  readCoached(id, householdId) { throw new Error('Not implemented'); }

  /** Persist a finished coached session only if still authorized and unoccupied. */
  async saveCoached(session, householdId, current) { throw new Error('Not implemented'); }

  /**
   * Save a session. The store keeps what the server holds in the stored record
   * and a whole-session save does not carry: strength runs (the union of both
   * sides is stored), voice memo decisions and the merged-from list.
   * @param {Object} session - Session to save
   * @param {string} householdId - Household ID
   * @param {Object} [options]
   * @param {boolean} [options.durable] - Flush to disk before returning
   * @returns {Promise<void>}
   */
  async save(session, householdId, options) {
    throw new Error('ISessionDatastore.save must be implemented');
  }

  /**
   * Load a session, change it and save it as one serialized step, so no other
   * save of the same session lands between the read and the write.
   * @param {string} sessionId - Session ID
   * @param {string} householdId - Household ID
   * @param {(record: Object|null) => Object|null|Promise<Object|null>} mutate - Gets the record as
   *   `findById` returns it (null for a new session when `create` is set); returns the session to store, or a falsy value to store nothing.
   *   Must not call `save` or `update` for the same session.
   * @param {Object} [options]
   * @param {boolean} [options.durable] - Flush to disk before returning
   * @param {boolean} [options.create] - Also call `mutate` when there is no such session
   * @returns {Promise<Object|null>} What `mutate` returned, or null when there is no such session
   */
  async update(sessionId, householdId, mutate, options) {
    throw new Error('ISessionDatastore.update must be implemented');
  }

  /**
   * The journal of a merge of `sourceId` into `targetId` that has not finished.
   * @returns {Promise<Object|null>} `{ step, files, ... }`, or null when no such merge is in progress
   */
  async readMergeJournal(sourceId, targetId, householdId) {
    throw new Error('ISessionDatastore.readMergeJournal must be implemented');
  }

  /** Record durably how far a merge has got. */
  async writeMergeJournal(sourceId, targetId, householdId, entry) {
    throw new Error('ISessionDatastore.writeMergeJournal must be implemented');
  }

  /** Forget a merge that has finished. */
  async clearMergeJournal(sourceId, targetId, householdId) {
    throw new Error('ISessionDatastore.clearMergeJournal must be implemented');
  }

  /**
   * Copy the source session's frame files into the target's frame folder
   * without changing the source. Safe to repeat.
   * @returns {Promise<{files: Object<string,string>, captures: Object[]}>} `files`: source file name to
   *   its name in the target. `captures`: the source's manifest entries, pointing at the target.
   */
  async copyCaptures(sourceId, targetId, householdId) {
    throw new Error('ISessionDatastore.copyCaptures must be implemented');
  }

  /**
   * Which of `filenames` are missing from the session's frame folder.
   * @returns {Promise<string[]>}
   */
  async missingCaptureFiles(sessionId, householdId, filenames) {
    throw new Error('ISessionDatastore.missingCaptureFiles must be implemented');
  }

  /**
   * Remove a source session whose content the target already holds. A frame is
   * removed only when the target holds an identical copy; the record is removed
   * last, and only when the source's media folder is gone.
   * @param {Object<string,string>} files - From `copyCaptures`
   * @returns {Promise<{retired: boolean, leftover: string[]}>}
   */
  async retireMergedSource(sourceId, targetId, householdId, files) {
    throw new Error('ISessionDatastore.retireMergedSource must be implemented');
  }

  /**
   * Find a session by ID
   * @param {string} sessionId - Session ID (YYYYMMDDHHmmss format)
   * @param {string} householdId - Household ID
   * @returns {Promise<Object|null>}
   */
  async findById(sessionId, householdId) {
    throw new Error('ISessionDatastore.findById must be implemented');
  }

  /**
   * Find sessions by date
   * @param {string} date - Date in YYYY-MM-DD format
   * @param {string} householdId - Household ID
   * @returns {Promise<Object[]>}
   */
  async findByDate(date, householdId) {
    throw new Error('ISessionDatastore.findByDate must be implemented');
  }

  /**
   * List all dates that have sessions
   * @param {string} householdId - Household ID
   * @returns {Promise<string[]>} Array of YYYY-MM-DD date strings
   */
  async listDates(householdId) {
    throw new Error('ISessionDatastore.listDates must be implemented');
  }

  /**
   * Find sessions in date range
   * @param {string} startDate - Start date
   * @param {string} endDate - End date
   * @param {string} householdId - Household ID
   * @returns {Promise<Object[]>}
   */
  async findInRange(startDate, endDate, householdId) {
    throw new Error('ISessionDatastore.findInRange must be implemented');
  }

  /**
   * The session files of a date range missing from `listed` (the ids a listing
   * of that range returned) because they could not be read. A session left out
   * on purpose (junk) is not one of them.
   * @param {string} startDate - Start date
   * @param {string} endDate - End date
   * @param {string} householdId - Household ID
   * @param {string[]} listed - Session ids
   * @returns {Promise<Array<{sessionId: string, date: string, startMs: number|null}>>} `startMs`: read off the
   *   id, null when it is no timestamp
   */
  async findUnread(startDate, endDate, householdId, listed) {
    throw new Error('ISessionDatastore.findUnread must be implemented');
  }

  /**
   * Find active (not ended) sessions
   * @param {string} householdId - Household ID
   * @returns {Promise<Object[]>}
   */
  async findActive(householdId) {
    throw new Error('ISessionDatastore.findActive must be implemented');
  }

  /**
   * Delete a session
   * @param {string} sessionId - Session ID
   * @param {string} householdId - Household ID
   * @returns {Promise<void>}
   */
  async delete(sessionId, householdId) {
    throw new Error('ISessionDatastore.delete must be implemented');
  }

  /**
   * Get storage paths for a session. Media paths carry the household. `captureDirs` lists every
   * folder that can hold the session's frames, `screenshotsDir` (the one to write to) first.
   * @param {string} sessionId - Session ID
   * @param {string} householdId - Household ID
   * @returns {{sessionDate: string, sessionsDir: string, screenshotsDir: string, captureDirs: string[]}}
   */
  getStoragePaths(sessionId, householdId) {
    throw new Error('ISessionDatastore.getStoragePaths must be implemented');
  }
}

export default ISessionDatastore;
