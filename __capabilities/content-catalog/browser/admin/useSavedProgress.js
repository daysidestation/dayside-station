import { useCallback, useMemo } from 'react';
import { useApiResource } from '../../../../frontend/src/lib/hooks/useApiResource.js';
import { listRoute } from '../../portable/list-route.mjs';
import { splitContentId } from '../lib/contentSearchLogic.js';

/** `files: video/a.mp4` and `files:video/a.mp4` are one content id. */
function contentKey(id) {
  const parsed = splitContentId(id);
  return parsed && `${parsed.source}:${parsed.localId}`;
}

/**
 * How far the household is in each item of a watchlist. The admin list answer
 * is the file as written; saved places come from the list route, matched by uid
 * or by content id. Display only: nothing here goes into the item that is saved.
 * @returns {(item: Object) => number|null} percent of an admin list item
 */
export function useSavedProgress(type, listName, items) {
  const contents = items.map(item => item.input ?? '').join('\n');
  const { data } = useApiResource(listRoute(`watchlist:${listName}`), {
    enabled: type === 'watchlists' && items.length > 0, deps: [contents], label: 'watchlist-progress',
  });
  const percents = useMemo(() => {
    const map = new Map();
    for (const item of data?.items ?? []) {
      if (!(item.percent > 0)) continue;
      if (item.uid) map.set(item.uid, item.percent);
      map.set(contentKey(item.id), item.percent);
    }
    return map;
  }, [data]);
  return useCallback(item => percents.get(item.uid) ?? percents.get(contentKey(item.input)) ?? null, [percents]);
}
