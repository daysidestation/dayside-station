// One household per store. Revision zero means create. Check expectedRevision
// under the same lock as the replacement, including decision and receipt data.
export class IRunStore {
  async list() { throw new Error('IRunStore.list must be implemented'); }
  async read(runId) { throw new Error('IRunStore.read must be implemented'); }
  // Run a synchronous callback under the writer lock, or return null on a stale revision.
  async withRevision(runId, expectedRevision, consume) { throw new Error('IRunStore.withRevision must be implemented'); }
  async compareAndSwap(runId, expectedRevision, next) { throw new Error('IRunStore.compareAndSwap must be implemented'); }
}
