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
  // Array and string IDB keys are distinct even for an arbitrary screen name.
  const candidateId = [id, 'candidate'];
  const get = key => operation('readonly', store => store.get(key), indexedDB);
  const remove = key => operation('readwrite', store => store.delete(key), indexedDB);
  const row = (key, { privateKey, publicKey, credentialId, renewAfter }) =>
    ({ privateKey, publicKey, credentialId, renewAfter, id: key, householdId, screenId, origin });
  return {
    householdId,
    get: () => get(id),
    delete: () => remove(id),
    put: record => operation('readwrite', store => store.put(row(id, record)), indexedDB),
    getCandidate: () => get(candidateId),
    deleteCandidate: () => remove(candidateId),
    putCandidate: record => operation('readwrite', store => store.put(row(candidateId, record)), indexedDB),
    activateCandidate: record => operation('readwrite', store => {
      store.put(row(id, record));
      return store.delete(candidateId);
    }, indexedDB),
  };
}
