/** One album for someone with a link. The secret leaves the address bar before anything is sent. */
import { GuestClient, createSigner, signerFrom } from '../../connectivity/portable/public.mjs';

const WORDS = { offline: 'This home is offline. Try again later.', session_invalid: 'This link is no longer active.', forbidden: 'This link is no longer active.' };
const at = id => document.getElementById(id);

/** The browser keeps the key without letting any page read it. Reloading works; copying the session does not. */
const saved = (mode, act) => new Promise((resolve, reject) => {
  const open = indexedDB.open('dayside-guest', 1);
  open.onupgradeneeded = () => open.result.createObjectStore('album');
  open.onerror = () => reject(open.error);
  open.onsuccess = () => { const deal = open.result.transaction('album', mode), ask = act(deal.objectStore('album')); deal.oncomplete = () => { open.result.close(); resolve(ask.result); }; deal.onerror = () => reject(deal.error); };
});
const dial = url => handlers => {
  const socket = new WebSocket(url);
  socket.onopen = handlers.opened;
  socket.onmessage = event => handlers.message(event.data);
  socket.onclose = handlers.closed;
  return { send: text => socket.send(text), close: () => socket.close() };
};

async function start() {
  const link = location.hash.length > 1 ? JSON.parse(decodeURIComponent(location.hash.slice(1))) : null;
  if (link) history.replaceState(null, '', location.pathname);
  let place = link ? { ...link, secret: undefined, pair: (await createSigner()).pair } : await saved('readonly', store => store.get('place'));
  if (!place) throw Object.assign(new Error(), { code: 'session_invalid' });
  const client = new GuestClient({ open: dial(place.relay), installation: place.installation, installationKey: place.key, signer: await signerFrom(place.pair) });
  if (!await client.connect()) throw Object.assign(new Error(), { code: 'offline' });
  if (link) {
    const { session } = await client.redeem(link.invitation, link.secret);
    place = { ...place, session };
    await saved('readwrite', store => store.put(place, 'place'));
  }
  client.session = place.session;
  const album = await client.request('albums.view', place.album);
  at('title').textContent = document.title = album.title;
  for (const { id, caption } of album.photos) {
    const figure = document.createElement('figure'), image = new Image(), words = document.createElement('figcaption');
    image.alt = words.textContent = caption;
    figure.append(image, words);
    at('photos').append(figure);
    // A link may cover the album without its photos. The caption then stands alone.
    try { image.src = 'data:image/png;base64,' + (await client.request('albums.photo', place.album, { id })).png; } catch (error) {
      if (error.code !== 'forbidden') throw error;
      image.remove();
    }
  }
}
start().catch(error => { at('photos').replaceChildren(); at('title').textContent = document.title = 'Shared album'; at('note').textContent = WORDS[error.code] ?? 'Something went wrong. Try the link again.'; });
