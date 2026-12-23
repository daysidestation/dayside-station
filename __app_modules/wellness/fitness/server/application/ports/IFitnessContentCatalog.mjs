/** The library of workout shows installed from the Starter Library, and the menu that lists only them. */
export const STARTER_FITNESS_LIBRARY = 'starter:fitness';

/**
 * Fitness-facing content capability.
 *
 * Implementations own provider identifiers, hierarchy fields, collection
 * paths, and watch-state namespaces.  Application services consume only the
 * semantic aliases documented by these methods.
 */
export class IFitnessContentCatalog {
  /** False when no configured source answers for this id (no id: the household's own source). */
  async serves(_contentId) { return true; }
  /** True for content that can be withdrawn at any moment, so its structure is never cached. */
  readsLive(_contentId) { return false; }
  /** Shows installed from the Starter Library, in the shape of `listConfiguredShows().shows`. */
  async listInstalledShows() { return []; }
  canonicalize(_contentId) { throw new Error('IFitnessContentCatalog.canonicalize not implemented'); }
  async resolvePlayables(_contentId) { throw new Error('IFitnessContentCatalog.resolvePlayables not implemented'); }
  async enrichWatchState(_items, _contentRef) { throw new Error('IFitnessContentCatalog.enrichWatchState not implemented'); }
  async getContainerInfo(_contentId) { throw new Error('IFitnessContentCatalog.getContainerInfo not implemented'); }
  async getItem(_contentId) { throw new Error('IFitnessContentCatalog.getItem not implemented'); }
  async listConfiguredShows() { throw new Error('IFitnessContentCatalog.listConfiguredShows not implemented'); }
  async collectionShowIds(_collectionId) { throw new Error('IFitnessContentCatalog.collectionShowIds not implemented'); }
  async listCollectionItems(_collectionId) { throw new Error('IFitnessContentCatalog.listCollectionItems not implemented'); }
  async describeItem(_contentId) { throw new Error('IFitnessContentCatalog.describeItem not implemented'); }
  describeFrom(_item, _info) { throw new Error('IFitnessContentCatalog.describeFrom not implemented'); }
  async enrichConfiguredPlaylists(_config) { throw new Error('IFitnessContentCatalog.enrichConfiguredPlaylists not implemented'); }
  async getGovernedItems(_labels, _options) { throw new Error('IFitnessContentCatalog.getGovernedItems not implemented'); }
}

export default IFitnessContentCatalog;
