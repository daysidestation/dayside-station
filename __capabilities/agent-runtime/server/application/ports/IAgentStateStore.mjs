/** Owner-scoped durable dispatch and interaction state. The update callback is
 * synchronous and must not perform external I/O. Implementations commit atomically.
 */
export class IAgentStateStore {
  load(_userId) { throw new Error('IAgentStateStore.load not implemented'); }
  /** Only what `select` picks from the state, as the caller's own copy. `select` must not change the state. */
  read(userId, select) { return structuredClone(select(this.load(userId))); }
  update(_userId, _change) { throw new Error('IAgentStateStore.update not implemented'); }
}
