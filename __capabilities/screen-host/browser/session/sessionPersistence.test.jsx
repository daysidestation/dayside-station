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
