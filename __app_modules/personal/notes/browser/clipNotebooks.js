import { useEffect, useState } from 'react';
import { readNotebooks } from './deliver.js';
import { orderNotebooks } from './notebookOrder.js';

const KEY = 'dayside.notes.clip';
const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) ?? {}; } catch { return {}; } };
const keep = value => { try { localStorage.setItem(KEY, JSON.stringify(value)); } catch { /* full or blocked: asked again next time */ } };
const isInbox = item => item.title.trim().toLowerCase() === 'inbox' && !item.parentId;

/**
 * Where a page is saved: `{ options, value, choose }`, an empty value being the Inbox, which is made when it is first
 * needed. The last choice and the last list are kept in this browser, so both are there at once and without the station.
 */
export function useClipNotebooks() {
  const [{ notebooks = [], chosen = '' }, setKept] = useState(read);
  const update = change => setKept(was => { const next = { ...was, ...change(was) }; keep(next); return next; });
  useEffect(() => {
    let left = false;
    readNotebooks().then(found => {
      if (left || !found) return;
      const list = found.map(({ id, title, parentId }) => ({ id, title, parentId }));
      // A notebook that is gone, or was somebody else's, is chosen no longer.
      update(was => ({ notebooks: list, chosen: list.some(item => item.id === was.chosen) ? was.chosen : '' }));
    }).catch(() => { /* the last list stays */ });
    return () => { left = true; };
  }, []);
  const options = [{ value: '', label: 'Inbox' }, ...orderNotebooks(notebooks).filter(({ item }) => !isInbox(item))
    .map(({ item, depth }) => ({ value: item.id, label: '\u00a0'.repeat(depth * 3) + item.title }))];
  return { options, value: chosen, choose: id => update(() => ({ chosen: id })) };
}
