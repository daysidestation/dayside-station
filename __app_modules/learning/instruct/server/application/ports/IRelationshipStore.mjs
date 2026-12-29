export class IRelationshipStore {
  /** Check authority under lock. Commit and retire readers in one synchronous step. */
  async compareAndSwap(expected, next, committed, permit) { throw new Error('IRelationshipStore.compareAndSwap required'); }
  /** Strict household snapshot. Only an absent store is empty. */
  async read() { throw new Error('IRelationshipStore.read required'); }
}
