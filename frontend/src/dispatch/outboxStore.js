// What a person sent, kept on this computer until their station has it. The popout writes here first and asks for
// delivery afterwards, so nothing depends on the popout staying open or on there being a connection.
//
// One item: { id, to, entry, title, at, person, state, why?, until? }
//   to      the app that takes it, or 'screen'
//   at      when it was written
//   person  whose it is, or null when nobody was known
//   until   a screen plays it by itself up to then, never later
//   state    'waiting', 'signin' (needs a sign-in), 'ask' (needs a press), 'refused' (why says so)
const DATABASE = 'dispatch-outbox';
const MAX_ITEMS = 200;
const MAX_BYTES = 20_000_000;
export const OLD_MS = 28 * 86_400_000;   // The station takes a written time up to 30 days back.

const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(DATABASE);
const changed = () => channel?.postMessage('changed');

function rows(mode, run) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DATABASE, 1);
    open.onupgradeneeded = () => open.result.createObjectStore('items', { keyPath: 'id' });
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const transaction = open.result.transaction('items', mode);
      const request = run(transaction.objectStore('items'));
      transaction.oncomplete = () => { open.result.close(); resolve(request.result); };
      transaction.onabort = transaction.onerror = () => { open.result.close(); reject(transaction.error); };
    };
  });
}

export const listItems = async () => (await rows('readonly', items => items.getAll())).sort((a, b) => a.at - b.at);
export const readItem = id => rows('readonly', items => items.get(id));

/** Null once it is kept, or why it cannot be. The same id is one item, so a second press replaces the first. */
export async function putItem(item) {
  const others = (await listItems()).filter(({ id }) => id !== item.id);
  if (others.length >= MAX_ITEMS || JSON.stringify([...others, item]).length > MAX_BYTES)
    return 'The outbox is full. Send or remove something in it first.';
  await rows('readwrite', items => items.put(item));
  changed();
  return null;
}

/** Changes an item that is still there. One that was removed meanwhile stays removed. */
export async function updateItem(id, change) {
  const item = await readItem(id);
  if (!item) return null;
  const next = { ...item, ...change };
  await rows('readwrite', items => items.put(next));
  changed();
  return next;
}

export async function removeItem(id) {
  await rows('readwrite', items => items.delete(id));
  changed();
}

export async function clearItems() {
  await rows('readwrite', items => items.clear());
  changed();
}

/** Calls `heard` whenever anything here changes, in any page of this extension. */
export function onOutbox(heard) {
  if (typeof BroadcastChannel === 'undefined') return () => {};
  const here = new BroadcastChannel(DATABASE);
  here.onmessage = () => heard();
  return () => here.close();
}
