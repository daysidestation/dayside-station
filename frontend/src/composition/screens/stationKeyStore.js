const DB_NAME = 'dayside-station-keys';
const STORE = 'keys';
const VERSION = 1;

export function stationKeyId({ origin = globalThis.location?.origin, householdId, screenId }) {
  if (!origin || !householdId || !screenId) throw new TypeError('Station key scope is incomplete');
  return [origin, householdId, screenId].map(value => value.replaceAll('%', '%25').replaceAll('|', '%7C')).join('|');
}

function openDatabase(indexedDB = globalThis.indexedDB) {
  if (!indexedDB) return Promise.reject(new Error('IndexedDB is unavailable'));
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, VERSION);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB open failed'));
  });
}

async function operation(mode, run, indexedDB) {
  const db = await openDatabase(indexedDB);
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const request = run(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
    });
  } finally { db.close(); }
}

export function createStationKeyStore({ householdId, screenId, origin = globalThis.location?.origin, indexedDB } = {}) {
  const id = stationKeyId({ origin, householdId, screenId });
  return {
    householdId,
    async get() { return operation('readonly', store => store.get(id), indexedDB); },
    async put(record) {
      const { privateKey, publicKey, credentialId, renewAfter } = record;
      return operation('readwrite', store => store.put({ privateKey, publicKey, credentialId, renewAfter, id, householdId, screenId, origin }), indexedDB);
    },
    async delete() { return operation('readwrite', store => store.delete(id), indexedDB); },
  };
}
