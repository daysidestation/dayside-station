import { useEffect, useState } from 'react';
import { confirmedStorageOwner, resourceSession } from '@/lib/resourceSession.js';
import { readNotebooks } from './deliver.js';
import { orderNotebooks } from './notebookOrder.js';

// A refusal hides the old choice across remounts, even if the next read is
// offline. Keep its contents intact until an authorized list replaces them.
const refused = key => key + '.refused';
function read(key) {
  try {
    if (!key || localStorage.getItem(refused(key))) return null;
    return JSON.parse(localStorage.getItem(key));
  } catch { return null; }
}
const isInbox = item => item.title.trim().toLowerCase() === 'inbox' && !item.parentId;

/** The default Inbox works offline. Only restore the confirmed owner's choices. */
export function useClipNotebooks() {
  const owner = confirmedStorageOwner();
  const key = owner && 'dayside.notes.clip.' + owner;
  const [kept, setKept] = useState(() => read(key));
  const [revision, retry] = useState(0);
  const [state, setState] = useState('loading');
  const { notebooks = [], chosen = '' } = kept ?? {};
  useEffect(() => {
    if (!key || !kept) return;
    const authorized = state === 'loaded' || state === 'empty';
    try {
      if (!authorized && localStorage.getItem(refused(key))) return;
      localStorage.setItem(key, JSON.stringify(kept));
      if (authorized) localStorage.removeItem(refused(key));
    } catch { /* full or blocked */ }
  }, [key, kept, state]);
  useEffect(() => {
    const session = resourceSession();
    let left = false;
    readNotebooks().then(found => {
      if (left || session !== resourceSession()) return;
      if (!found) throw new Error('Unavailable');
      const list = found.map(({ id, title, parentId }) => ({ id, title, parentId }));
      setKept(was => ({ notebooks: list, chosen: list.some(item => item.id === was?.chosen) ? was.chosen : '' }));
      setState(list.length ? 'loaded' : 'empty');
    }).catch(error => {
      if (left || session !== resourceSession()) return;
      if ([401, 403].includes(error.status)) {
        if (key) {
          try { localStorage.setItem(refused(key), '1'); } catch { /* blocked */ }
        }
        setKept(null);
      }
      setState('failed');
    });
    return () => { left = true; };
  }, [revision]);
  const options = [{ value: '', label: 'Inbox' }, ...orderNotebooks(notebooks).filter(({ item }) => !isInbox(item))
    .map(({ item, depth }) => ({ value: item.id, label: '\u00a0'.repeat(depth * 3) + item.title }))];
  return {
    options, value: chosen, choose: id => setKept({ notebooks, chosen: id }),
    known: Boolean(kept), state, retry: () => { setState('loading'); retry(value => value + 1); },
  };
}
