// Finish the snapshot before changing read status. Editing a filtered stream
// mid-page can shift the cursor and skip articles.
export async function collectReaderChanges({ feedIds, action, readPage, signal }) {
  const scope = new Set(feedIds);
  const changes = new Map();
  const seen = new Set();
  let cursor;
  do {
    signal.throwIfAborted();
    const params = new URLSearchParams({ count: '200' });
    if (scope.size) params.set('feeds', [...scope].join(','));
    if (action === 'read') params.set('excludeRead', 'true');
    if (cursor) params.set('continuation', cursor);
    const page = await readPage(params, signal);
    for (const item of page.items) {
      if (!item.id || (scope.size && !scope.has(item.feedId))) continue;
      if (Boolean(item.state?.isRead ?? item.isRead) === (action === 'read')) continue;
      changes.set(item.id, { id: item.id, state: item.state, stateKey: item.stateKey, isRead: item.isRead });
    }
    cursor = page.continuation;
    if (cursor && seen.has(cursor)) throw new Error('Repeated Reader cursor');
    seen.add(cursor);
  } while (cursor);
  return [...changes.values()];
}
