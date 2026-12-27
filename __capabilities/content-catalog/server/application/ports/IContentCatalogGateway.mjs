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
  resolvePlayables() { throw new Error('resolvePlayables must be implemented'); }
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
  progressNamespace() { throw new Error('progressNamespace must be implemented'); }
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
}

export function assertContentCatalogGateway(catalog) {
  const required = [
    'resolve', 'resolveSource', 'hasSource', 'getItem', 'getList',
    'resolvePlayables', 'resolveLaunchables', 'sourceNames', 'sourcesFor',
    'resolveQueryScope', 'search', 'progressNamespace', 'describeItem',
  ];
  for (const method of required) {
    if (typeof catalog?.[method] !== 'function') {
      throw new Error(`Content catalog gateway requires ${method}()`);
    }
  }
  return catalog;
}
