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

/**
 * Menu scope: which libraries a browsable menu (collection / library listing)
 * may show items from. Config `content_scope.menus`:
 *   - absent            -> the fitness library only (`plex.library_id`)
 *   - a list of ids     -> those libraries
 *   - `off`, false or [] -> menus are disabled (an empty set)
 * Separate from `show_libraries`, which governs opening and launching a show.
 */
export function resolveMenuLibraries(rawConfig) {
  const listed = rawConfig?.content_scope?.menus;
  if (listed === undefined || listed === null) return new Set([asKey(rawConfig?.plex?.library_id ?? 14)]);
  if (listed === false || listed === 'off') return new Set();
  const ids = Array.isArray(listed) ? listed : [listed];
  return new Set(ids.map(asKey).filter(Boolean));
}

/** Keep the items whose library is allowed; an item with an unknown library is dropped. */
export function filterMenuItems(items, allowed) {
  const kept = [];
  let dropped = 0;
  for (const item of items || []) {
    if (isShowInScope(item, allowed)) kept.push(item); else dropped += 1;
  }
  return { kept, dropped };
}

/** Apply show policy after menu scope, preserving navigation targets. */
export function filterLaunchableShows(items, deny) {
  return items.filter(item => {
    // toListItem serializes metadata.type and FitnessMenu defaults it to show.
    const type = item.metadata?.type || 'show';
    return type !== 'show' || (typeof deny === 'function' && !deny(item));
  });
}
