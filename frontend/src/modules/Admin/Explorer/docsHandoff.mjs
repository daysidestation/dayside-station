// The filtered catalog owns visibility. Never infer a variant from a prefix.
export function resolveDocsTarget(id, visible, release, requested) {
  if (!id || !visible.includes(id)) return 'unavailable';
  return release?.trim() && release === requested ? 'ready' : 'mismatch';
}

export function requestedOperation(search) {
  const query = new URLSearchParams(search);
  if (!query.has('operation')) return null;
  return query.size === 1 ? query.get('operation') : '';
}

// Only the local catalog may identify the installed revision and verified
// public release. A wire version or frontend cache key cannot establish either.
const revision = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value) ? value : null;

export function docsHandoff(id, rows, catalog) {
  const installed = revision(catalog.sourceSha);
  const published = revision(catalog.docs?.sourceSha);
  const status = resolveDocsTarget(id, rows.map(row => row.id), installed, published);
  if (status === 'unavailable') return { status };
  const publicIds = catalog.docs?.publishedIds;
  const linkable = status === 'ready' && Array.isArray(publicIds) && publicIds.includes(id)
    && /^[A-Za-z0-9][A-Za-z0-9._~-]*$/.test(id);
  return { status, installed, published,
    href: linkable ? 'https://daysidestation.dev/docs/http/' + encodeURIComponent(id) + '/' : null };
}
