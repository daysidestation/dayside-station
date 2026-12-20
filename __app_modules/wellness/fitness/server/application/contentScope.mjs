/**
 * Content scope: which Plex libraries the fitness app may open a show from.
 * Config `content_scope.show_libraries` (list of library ids); default is the
 * fitness library (`plex.library_id`). The Media app is not governed by this.
 */
const asKey = (v) => (v == null || v === '' ? null : String(v));

export function resolveShowLibraries(rawConfig) {
  const listed = rawConfig?.content_scope?.show_libraries;
  const ids = Array.isArray(listed) && listed.length
    ? listed
    : [rawConfig?.plex?.library_id ?? 14];
  return new Set(ids.map(asKey).filter(Boolean));
}

/** Library id of a catalog item (show container), wherever the adapter put it. */
export function itemLibraryId(item) {
  return asKey(item?.metadata?.librarySectionID ?? item?.librarySectionID);
}

/** Fails closed: an item whose library is unknown is out of scope. */
export function isShowInScope(item, allowed) {
  const lib = itemLibraryId(item);
  return lib != null && allowed.has(lib);
}
