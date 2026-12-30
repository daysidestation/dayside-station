/**
 * IScreenRegistryDatastore — port for the household screen registry
 * (#domains/media/screenRegistry: `{ screens, aliases }`).
 *
 * Owned by the application layer; implemented by a persistence adapter.
 */
export class IScreenRegistryDatastore {
  /** @param {string} [householdId] @returns {Promise<{screens:Object, aliases:Object}>} */
  async load(householdId) {
    throw new Error('IScreenRegistryDatastore.load must be implemented');
  }

  /** @param {{screens:Object, aliases:Object}} state @param {string} [householdId] @returns {Promise<void>} */
  async save(state, householdId) {
    throw new Error('IScreenRegistryDatastore.save must be implemented');
  }

  /**
   * Keep a copy of entries the registry is about to drop by itself, so that they can be put back.
   * @param {Array<{id:string, name:string|null, lastSeen:string|null, removedAt:string, reason:string, entry:Object}>} removed
   * @param {string} [householdId] @returns {Promise<void>}
   */
  async keepRemoved(removed, householdId) {
    throw new Error('IScreenRegistryDatastore.keepRemoved must be implemented');
  }

  /** The newest copy kept of an entry the registry dropped (without an id: of any), or null. @param {string|null} [id] @param {string} [householdId] @returns {Promise<Object|null>} */
  async lastRemoved(id, householdId) {
    throw new Error('IScreenRegistryDatastore.lastRemoved must be implemented');
  }
}

export default IScreenRegistryDatastore;
