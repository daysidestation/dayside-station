/**
 * Whether a content id belongs to a source of paged documents: one that gives page manifests.
 * The catalog answers from its table of sources, so a load can ask without reading the item.
 *
 * @param {{resolve: Function, supports: Function}|null} contentCatalog
 * @returns {(contentId: string) => boolean}
 */
export function createPagedDocumentPolicy(contentCatalog) {
  return (contentId) => {
    const resolution = contentCatalog?.resolve?.(contentId);
    return !!resolution && contentCatalog.supports?.(resolution, 'getPageManifest') === true;
  };
}
