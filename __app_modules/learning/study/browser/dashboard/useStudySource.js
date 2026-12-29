import { useCallback, useSyncExternalStore } from 'react';
import { DaysideAPI } from '@/lib/api.mjs';
import { whileDocumentVisible } from '@/lib/hooks/useVisibleRefresh.js';
import { watchlistPath } from '../schedule.js';

// Only mounted tiles share a snapshot. A path alone cannot identify its owner.
const active = new Map();
const initial = { loading: true, data: null, error: null };
/** A definite answer against a list, as opposed to no answer at all. */
export const accessDenied = error => [401, 403, 404].includes(error?.status);
const accountKey = scope => JSON.stringify([scope.household, scope.owner]);

function subscribe(key, notify) {
  let entry = active.get(key);
  if (!entry) {
    const [account, name, path] = JSON.parse(key);
    entry = { account, name, path, state: initial, listeners: new Set() };
    active.set(key, entry);
    entry.release = whileDocumentVisible(() => {
      const poll = () => { if (!entry.request) read(entry); };
      window.addEventListener('focus', poll);
      const timer = setInterval(poll, 60000);
      poll();
      return () => {
        window.removeEventListener('focus', poll);
        clearInterval(timer);
      };
    });
    if (!entry.request) read(entry);
  }
  entry.listeners.add(notify);
  return () => {
    entry.listeners.delete(notify);
    if (entry.listeners.size) return;
    entry.release();
    entry.request?.abort();
    active.delete(key);
  };
}

function append(previous, page) {
  if (!previous) return page;
  const resumed = item => item?.seconds || item?.percent;
  const preferResume = !page.source?.paced && !resumed(previous.next) && resumed(page.next);
  return { ...page, items: previous.items.concat(page.items),
    next: preferResume ? page.next : previous.next ?? page.next };
}

async function read(entry, more = false) {
  if (!entry) return;
  const previous = entry.state.data;
  if (more && (!previous?.cursor || entry.request)) return;
  entry.request?.abort();
  const request = new AbortController();
  entry.request = request;
  const publish = state => {
    entry.state = state;
    entry.listeners.forEach(notify => notify());
  };
  publish({ data: previous, loading: !previous, loadingMore: more });
  try {
    // Re-fetch the open pages on focus so a selected lesson stays in the sheet.
    let data = more ? previous : null;
    const count = more ? 1 : entry.depth || 1;
    let depth = more ? entry.depth : 0;
    for (let i = 0; i < count; i++) {
      const path = data ? entry.path + '?cursor=' + encodeURIComponent(data.cursor) : entry.path;
      const page = await DaysideAPI(path, {}, 'GET', { signal: request.signal });
      if (request.signal.aborted) return;
      data = append(data, page);
      depth++;
      if (!data.cursor) break;
    }
    entry.depth = depth;
    publish({ data, loading: false });
  } catch (error) {
    if (request.signal.aborted) return;
    const denied = accessDenied(error);
    if (denied) window.dispatchEvent(new Event('study:access-changed'));
    // Only a refusal clears an open list. Without an answer it stays, and says it was not refreshed.
    if (denied) publish({ error, data: null, loading: false });
    else publish(more ? { data: previous, loadMoreError: error } : { error, data: previous, loading: false });
  } finally {
    if (entry.request === request) entry.request = null;
  }
}

export function refreshStudySource(scope, name) {
  return Promise.all([...active.values()]
    .filter(entry => entry.account === accountKey(scope) && (!name || entry.name === name))
    .map(entry => read(entry)));
}

export function useStudySource(scope, source, medium = 'read') {
  const name = encodeURIComponent(source?.name);
  const path = source?.kind === 'scripture'
    ? watchlistPath + '/' + name + (medium === 'listen' ? '?medium=listen' : '')
    : '/api/v1/content/study/catalog/' + name;
  const key = source?.name ? JSON.stringify([accountKey(scope), source.name, path]) : null;
  const state = useSyncExternalStore(
    useCallback(notify => key ? subscribe(key, notify) : () => {}, [key]),
    () => active.get(key)?.state ?? initial,
    () => initial,
  );
  const reload = useCallback(() => read(active.get(key)), [key]);
  const loadMore = useCallback(() => read(active.get(key), true), [key]);
  return { ...state, reload, loadMore };
}
