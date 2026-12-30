/**
 * What a region that waits for data shows: 'loading', 'empty', 'failed' or 'loaded'.
 *
 * `data` is what is known so far. null and undefined mean nothing is known yet, which
 * is loading even before the read starts. Known data stays on the page: a refresh, or
 * a refresh that fails, never brings the placeholder back.
 */
export function dataOutcome({ data, loading = false, error = null, isEmpty = noItems } = {}) {
  if (data != null) return isEmpty(data) ? 'empty' : 'loaded';
  return error && !loading ? 'failed' : 'loading';
}

function noItems(data) {
  return Array.isArray(data) && data.length === 0;
}
