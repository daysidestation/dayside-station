import { useEffect, useRef, useState } from 'react';
import { subscribeToStorageKey } from '@/lib/browserPreference.js';
import { confirmedStorageOwner, resourceSession } from '@/lib/resourceSession.js';
import { readNotebooks } from './deliver.js';
import { orderNotebooks } from './notebookOrder.js';

// A refusal hides the old choice across remounts, even if the next read is
// offline. Keep its contents intact until an authorized list replaces them.
const refused = key => key + '.refused';
const pickers = new Set();
function refusal(key) {
  try { return key && localStorage.getItem(refused(key)); } catch { return null; }
}
function read(key) {
  try {
    if (!key || refusal(key)) return null;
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
  const choice = useRef(chosen);
  function keep(next, fresh = false) {
    choice.current = next.chosen;
    setKept(next);
    if (!key) return;
    try {
      localStorage.setItem(key, JSON.stringify(next));
      if (fresh) localStorage.removeItem(refused(key));
    } catch { /* full or blocked */ }
  }
  useEffect(() => {
    const session = resourceSession();
    const startedWith = refusal(key);
    let left = false;
    // Retire both mounted lists and outstanding reads for this owner.
    function deny(ownerKey) {
      if (key !== ownerKey || session !== resourceSession()) return;
      left = true;
      setKept(null);
      setState('failed');
    }
    pickers.add(deny);
    function checkRefusal() {
      const marker = refusal(key);
      if (marker && marker !== startedWith) deny(key);
    }
    const unsubscribe = key && subscribeToStorageKey(refused(key), checkRefusal);
    readNotebooks().then(found => {
      if (left || session !== resourceSession()) return;
      checkRefusal();
      if (left) return;
      if (!found) throw new Error('Unavailable');
      const list = found.map(({ id, title, parentId }) => ({ id, title, parentId }));
      keep({ notebooks: list, chosen: list.some(item => item.id === choice.current) ? choice.current : '' }, true);
      setState(list.length ? 'loaded' : 'empty');
    }).catch(error => {
      if (left || session !== resourceSession()) return;
      if ([401, 403].includes(error.status)) {
        if (key) {
          try { localStorage.setItem(refused(key), crypto.getRandomValues(new Uint32Array(2)).join('.')); } catch { /* blocked */ }
        }
        for (const denyPicker of pickers) denyPicker(key);
        return;
      }
      setState('failed');
    });
    return () => { left = true; pickers.delete(deny); unsubscribe?.(); };
  }, [key, revision]);
  const options = [{ value: '', label: 'Inbox' }, ...orderNotebooks(notebooks).filter(({ item }) => !isInbox(item))
    .map(({ item, depth }) => ({ value: item.id, label: '\u00a0'.repeat(depth * 3) + item.title }))];
  return {
    options, value: chosen, choose: id => { if (!refusal(key)) keep({ notebooks, chosen: id }); },
    known: Boolean(kept), state, retry: () => { setState('loading'); retry(value => value + 1); },
  };
}
