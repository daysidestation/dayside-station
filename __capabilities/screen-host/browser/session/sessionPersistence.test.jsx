import { it, expect } from 'vitest';
import { savePersistedSession, loadPersistedSession, updatePersistedSpot, SESSION_STORAGE_PREFIX, clearPersistedSession } from './sessionPersistence.js';

it('updates the spot without rewriting the concert queue and discards the spot on replacement', () => {
  const item = {contentId:'plex:1',queueItemId:'q'};
  const s = {state:'playing',currentItem:item,queue:{items:[item],currentIndex:0},position:0};
  savePersistedSession('tv',s);
  const stored = localStorage.getItem(SESSION_STORAGE_PREFIX+'tv');
  expect(updatePersistedSpot('tv',{...s,position:90})).toBe(true);
  expect(localStorage.getItem(SESSION_STORAGE_PREFIX+'tv')).toBe(stored);
  expect(loadPersistedSession('tv').snapshot.position).toBe(90);
  savePersistedSession('tv',s);
  expect(loadPersistedSession('tv').snapshot.position).toBe(0);
  clearPersistedSession('tv');
  expect(loadPersistedSession('tv')).toBeNull();
});

it('advances the concert and saves modes and position without rewriting unchanged queue entries', () => {
  const items = Array.from({length: 40}, (_, n) => ({
    queueItemId: 'q'+n, contentId: 'plex:1#'+n, surround: { title: 'Concert' }, segment: { start: 30*n },
  }));
  const snapshot = i => ({state:'playing',currentItem:items[i],position:i*30,
    queue:{items:items.map(item=>({...item})),currentIndex:i,executionOrder:items.slice(i).map(item=>item.queueItemId)}});
  const key = SESSION_STORAGE_PREFIX+'clips';
  savePersistedSession('clips',snapshot(0));
  const base = localStorage.getItem(key);
  savePersistedSession('clips',snapshot(1),{repeat:'off'});
  expect(localStorage.getItem(key)).toBe(base);
  expect(updatePersistedSpot('clips',{...snapshot(1),position:37})).toBe(true);
  expect(loadPersistedSession('clips')).toMatchObject({snapshot:{...snapshot(1),position:37},modes:{repeat:'off'}});
  items[3] = {...items[3],title:'Changed'};
  savePersistedSession('clips',snapshot(2));
  expect(localStorage.getItem(key)).not.toBe(base);
  expect(loadPersistedSession('clips').snapshot.queue.items[3].title).toBe('Changed');
  clearPersistedSession('clips');
});

it('preserves the original restore time and clears the cached visit on stop', () => {
  const items = Array.from({length:32}, (_,i) => ({queueItemId:String(i), segment:{start:i}, surround:{}}));
  const session = i => ({state:'paused', currentItem:items[i], queue:{items,currentIndex:i}, position:i});
  const savedAt = new Date(Date.now()-60000).toISOString();
  savePersistedSession('restoring',session(0));
  savePersistedSession('restoring',session(1),null,{restored:true,savedAt});
  expect(updatePersistedSpot('restoring',session(1))).toBe(false);
  expect(loadPersistedSession('restoring')).toMatchObject({restored:true,savedAt,snapshot:session(1)});
  clearPersistedSession('restoring');
  savePersistedSession('restoring',session(2));
  expect(loadPersistedSession('restoring')).toMatchObject({restored:false,snapshot:session(2)});
  clearPersistedSession('restoring');
});
