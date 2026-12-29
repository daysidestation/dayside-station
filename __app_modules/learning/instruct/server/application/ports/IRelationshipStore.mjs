export class IRelationshipStore {
  /** Strict household snapshot. Only an absent store is empty. */
  async read() { throw new Error('IRelationshipStore.read required'); }
}
