/** Semantic outbound contract for the heterogeneous content catalog. */
export class IContentCatalogGateway {
  resolve() { throw new Error('resolve must be implemented'); }
  resolveSource() { throw new Error('resolveSource must be implemented'); }
  hasSource() { throw new Error('hasSource must be implemented'); }
  /**
   * getItem(resolution, contentRef, { inheritKind, unplayable, contents }?) — `inheritKind: false` answers the item
   * from its own record, without reading its parent for its kind: for a caller that does not
   * describe the item (a thumbnail, a title). `contents: false` answers a container's title and picture
   * without opening everything it holds (no `childCount`). Sources may ignore them.
   */
  getItem() { throw new Error('getItem must be implemented'); }
  /** getList(resolution, contentRef, {viewer, participantLaunchVersion}) forwards request context to a source. */
  getList() { throw new Error('getList must be implemented'); }
  /**
   * readList(resolution, contentRef): getList for a caller that must tell a list it could not read (throws) from an
   * empty one, and from one the source does not have (null).
   */
  async readList(resolution, contentRef) { return (await this.getList(resolution, contentRef)) ?? null; }
  /**
   * Optional: one `{ skip, take }` window of a container as `{ items, total }`,
   * or null when the source cannot page it (the caller then uses getList).
   */
  async getListPage() { return null; }
  /**
   * Optional: every leaf under a container (a show's episodes) in one source
   * read, each naming its parent in `metadata.parentId`; null when the source
   * cannot.
   */
  async getContainerLeaves() { return null; }
  /**
   * resolvePlayables(resolution, contentRef, { strict, opened, withinMs }?): what plays, in order; null when the source
   * plays nothing. A query leaves its titles for their turn (`unopened: true`, without a media address): a caller that
   * cannot open them itself says `opened: true`. `withinMs` is how long it waits for that.
   */
  resolvePlayables() { throw new Error('resolvePlayables must be implemented'); }
  /** Who opens those titles, given once it is made. */
  opensTitlesWith() {}
  /**
   * plays(resolution, type?): whether a source has anything to play in an item of this type, known without
   * reading it. False for a comic; true says only that there may be.
   */
  plays() { return true; }
  resolveLaunchables() { throw new Error('resolveLaunchables must be implemented'); }
  sourceNames() { throw new Error('sourceNames must be implemented'); }
  sourcesFor() { throw new Error('sourcesFor must be implemented'); }
  resolveQueryScope() { throw new Error('resolveQueryScope must be implemented'); }
  /**
   * search(sourceName, query, options?) — `options.signal` cancels the
   * source's search (a client that moved on, a source past its deadline);
   * `options.onPartial({ items })` lets a source hand over an early batch.
   * Sources may ignore both.
   */
  search() { throw new Error('search must be implemented'); }
  /** The stored partition an item's watch progress belongs to. Opaque to callers. */
  progressNamespace() { throw new Error('progressNamespace must be implemented'); }
  /**
   * The name a source's progress is filed under. Stored with people's history,
   * so it does not follow a rename of the source.
   */
  progressIdentity(resolution) { return resolution?.source; }
  /** Whether a source files progress per library, so all of it can be read at once. */
  usesSourceProgress() { return false; }
  /** The progress partition of a named list, or null. */
  async listNamespace() { return null; }
  describeItem() { throw new Error('describeItem must be implemented'); }
  /**
   * Optional provider capability: pageManifest(resolution) -> the page manifest of a
   * paged readable item (`#shared/contracts/reading/pageManifest.mjs`), or null when
   * the source has none. A source that cannot be read throws.
   */
  async pageManifest() { return null; }
  /**
   * Optional provider capability: qualityOptions(item, resolution) -> [{ id, format? }].
   * The qualities this item can be played at, best first: 'auto', then ladder rungs
   * (`#shared/contracts/media/playbackQuality.mjs`), then 'audio' when a sound-only
   * stream exists. A source that does not announce answers [{ id: 'auto' }].
   */
  async qualityOptions() { return [{ id: 'auto' }]; }

  // Optional lookups. A catalog that has nothing to say keeps these answers.

  /**
   * Other ids that address the same file as `contentId`, each
   * `{ contentId, source, title, capabilities }`. Empty when there are none.
   */
  async findAlternates() { return []; }
  /** `{ item, presence }`, presence one of found | missing | unreachable. Takes getItem's options. */
  async findItem() { return { item: null, presence: 'unreachable' }; }
  async getMetadata() { return null; }
  async getThumbnailUrl() { return null; }
  async getContainerInfo() { return null; }
  /** `{ parent, items }` around an item, or null when its source has no such view. */
  async resolveSiblings() { return null; }
  /** What a person can do with an item: playable, displayable, listable, ... */
  capabilities() { return []; }
  /** Whether an item's source offers a named optional operation. */
  supports() { return false; }
  async participantActionDescriptor() { return null; }
  containerType() { return 'watchlist'; }
  containerAliases() { return {}; }

  categories() { return []; }
  providers() { return []; }
  sourcesByCategory() { return []; }
  isSourceSearchable() { return false; }
  searchCapabilities() { return { canonical: [], specific: [] }; }
  queryMappings() { return {}; }
  /** Sources that can build their search index ahead of the first search. */
  searchPreparableSources() { return []; }
  async prepareSearch() { return null; }
  async listSource() { return []; }
  /** `{ source, id }` for text that names one item outright, or null. */
  parseDirectReference() { return null; }
  parseDirectReferences() { return []; }

  playbackSourceReference(contentId) { return this.resolve(contentId); }
  async playbackManifest() { return { kind: 'unsupported' }; }
  playbackPreparation() { return { supported: false, reason: 'unsupported' }; }
  async preparePlayback() { return { kind: 'unsupported', reason: 'unsupported' }; }
  audioListSources() { return []; }
  async findAudioListItem() { return null; }
  async audioListPage() { return null; }
  async audioRendition() { return null; }
}

/** Everything a caller may ask of a catalog, required or defaulted. */
const OPERATIONS = Object.getOwnPropertyNames(IContentCatalogGateway.prototype).filter((name) => name !== 'constructor');

/**
 * Refuses a catalog that lacks any operation of the port. One that extends
 * IContentCatalogGateway inherits the optional answers.
 */
export function assertContentCatalogGateway(catalog) {
  for (const method of OPERATIONS) {
    if (typeof catalog?.[method] !== 'function') {
      throw new Error(`Content catalog gateway requires ${method}()`);
    }
  }
  return catalog;
}
