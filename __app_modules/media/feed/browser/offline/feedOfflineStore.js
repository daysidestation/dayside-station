import { getToken } from '../../../../../frontend/src/lib/auth.js';
import { createIndexedDbOpener, requestResult, transactionDone } from '../../../../../frontend/src/lib/indexedDb.js';

const DB_NAME = 'dayside-feed-offline-v2';
const STORE = 'editions';
const MAX_EDITIONS = 100;
const openDb = createIndexedDbOpener(DB_NAME, 1, db => {
  if (!db.objectStoreNames.contains(STORE)) {
    const store = db.createObjectStore(STORE, { keyPath: 'key' });
    store.createIndex('user', 'user', { unique: false });
    store.createIndex('savedAt', 'savedAt', { unique: false });
  }
}, { waitWhileBlocked: true });

function tuple(...parts) {
  if (!parts.every(part => typeof part === 'string' && part.trim())) throw new Error('Offline account or item unavailable.');
  return JSON.stringify(parts);
}

export function offlineKey(homeId, personId, itemId) {
  return tuple(homeId, personId, itemId);
}

// Scoped session claims select local storage only. The API authorizes every replay.
function userScope() {
  const token = getToken();
  const parts = token?.split('.');
  if (parts?.length !== 3 || !parts.every(Boolean)) throw new Error('Offline account unavailable.');
  const encoded = parts[1].replace(/-/g, '+').replace(/_/g, '/');
  const bytes = Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
  const { hid, sub, aid, sid, exp } = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  if (!Number.isFinite(exp) || exp * 1000 <= Date.now()) throw new Error('Offline session expired.');
  tuple(aid, sid);
  return tuple(hid, sub);
}

function current(user, value) {
  if (userScope() !== user) throw new Error('Offline account changed.');
  return value;
}

async function objectStore(mode) {
  const db = await openDb();
  return db.transaction(STORE, mode).objectStore(STORE);
}

function editionKey(user, id) {
  return offlineKey(...JSON.parse(user), id);
}

function newestFirst(rows = []) {
  return rows.sort((a, b) => b.savedAt - a.savedAt);
}

export async function getOfflineEdition(id) {
  const user = userScope();
  const store = await objectStore('readonly');
  return current(user, await requestResult(store.get(editionKey(user, id))));
}

export async function listOfflineEditions() {
  const user = userScope();
  const store = await objectStore('readonly');
  return current(user, newestFirst(await requestResult(store.index('user').getAll(user))));
}

export async function saveOfflineEdition(item, detail = null) {
  if (!item?.id) throw new Error('Feed item id required');
  const user = userScope();
  const row = { key: editionKey(user, item.id), user, item, detail, savedAt: Date.now() };
  const transaction = current(user, await openDb()).transaction(STORE, 'readwrite');
  const store = transaction.objectStore(STORE);
  store.put(row);
  const request = store.index('user').getAll(user);
  request.onsuccess = () => {
    // Queue deletes while the native transaction is active.
    for (const edition of newestFirst(request.result).slice(MAX_EDITIONS)) {
      store.delete(edition.key);
    }
  };
  await transactionDone(transaction);
  return current(user, row);
}

export async function removeOfflineEdition(id) {
  const user = userScope();
  const transaction = current(user, await openDb()).transaction(STORE, 'readwrite');
  transaction.objectStore(STORE).delete(editionKey(user, id));
  await transactionDone(transaction);
}

export function offlineStorageUser() {
  return userScope();
}

// A blocked identity read cannot establish whose offline changes would be stored.
export function feedQueueOwner() {
  try { return offlineStorageUser(); }
  catch { return null; }
}
