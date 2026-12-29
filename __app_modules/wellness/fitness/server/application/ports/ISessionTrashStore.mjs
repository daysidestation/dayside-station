/** Persistence boundary for the recoverable fitness-session trash queue. */
export class ISessionTrashStore {
  /** @returns {Promise<Array<{household: string|null, date: string, entries: Object[]}>|null>} `household` is null for the old shared tree. */
  async listRetentionBatches() {
    throw new Error('ISessionTrashStore.listRetentionBatches must be implemented');
  }

  async permanentlyDelete(_entry) {
    throw new Error('ISessionTrashStore.permanentlyDelete must be implemented');
  }

  async pruneBatchIfEmpty(_batch) {
    throw new Error('ISessionTrashStore.pruneBatchIfEmpty must be implemented');
  }
}
