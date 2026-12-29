// One household per store. A save replaces a session only when the stored
// copy still equals `previous`, under the same lock as the write.
export class ISessionStore {
  async list() { throw new Error('ISessionStore.list must be implemented'); }
  async read(sessionId) { throw new Error('ISessionStore.read must be implemented'); }
  // Returns false, writing nothing, when `permitted` no longer holds.
  async save(next, previous, permitted) { throw new Error('ISessionStore.save must be implemented'); }
}
