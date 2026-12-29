// @vitest-environment jsdom
/** The guest page against a scripted household: what it shows, and what it clears. */
import { beforeEach, expect, it, vi } from 'vitest';

const household = vi.hoisted(() => ({ answer: null }));
vi.mock('../../connectivity/portable/public.mjs', () => ({
  createSigner: async () => ({ pair: {} }), signerFrom: async () => ({}),
  GuestClient: class {
    connect = async () => true;
    redeem = async () => ({ session: 'one' });
    request = async (...call) => household.answer(...call);
  },
}));

const refused = code => Object.assign(new Error(code), { code });
const at = id => document.getElementById(id);
const captions = () => [...document.querySelectorAll('figcaption')].map(node => node.textContent);
const settled = check => vi.waitFor(check, { timeout: 2000, interval: 5 });
// What an album owner sends: a title, and an ID and caption for each photo.
const view = { title: 'Lake days', photos: [{ id: 'one', caption: 'The boat' }, { id: 'two', caption: 'Lunch' }] };

beforeEach(() => {
  vi.resetModules();
  document.title = '';
  document.body.innerHTML = '<h1 id="title"></h1><p id="note"></p><div id="photos"></div>';
  location.hash = encodeURIComponent(JSON.stringify({ relay: 'ws://relay.example', invitation: 'i', secret: 's', album: 'lake' }));
  // Just enough of a browser database for the page to keep its place.
  globalThis.indexedDB = { open: () => {
    const open = { result: { close() {}, transaction: () => { const deal = { objectStore: () => ({ put: () => ({}) }) }; setTimeout(() => deal.oncomplete()); return deal; } } };
    setTimeout(() => open.onsuccess());
    return open;
  } };
});

it('IF12.5: shows an album whose photos hold only an ID and a caption', async () => {
  household.answer = (operation, album, input) => operation === 'albums.view' ? view : { png: 'png-' + input.id };
  await import('./album.mjs');
  await settled(() => expect([...document.images].map(image => image.src)).toEqual(['data:image/png;base64,png-one', 'data:image/png;base64,png-two']));
  expect(at('title').textContent).toBe('Lake days');
  expect(captions()).toEqual(['The boat', 'Lunch']);
});

it('IF12.3: keeps the captions when the link does not include the photos', async () => {
  household.answer = operation => { if (operation === 'albums.view') return view; throw refused('forbidden'); };
  await import('./album.mjs');
  await settled(() => expect(captions()).toEqual(['The boat', 'Lunch']));
  await settled(() => expect(document.images).toHaveLength(0));
  expect(at('title').textContent).toBe('Lake days');
  expect(at('note').textContent).toBe('');
});

it.each([['session_invalid', 'This link is no longer active.'], ['offline', 'This home is offline. Try again later.']])(
  'IF12.4: clears the album when opening it ends with %s', async (code, words) => {
    household.answer = (operation, album, input) => {
      if (operation === 'albums.view') return view;
      if (input.id === 'one') return { png: 'png-one' };
      throw refused(code);
    };
    await import('./album.mjs');
    await settled(() => expect(at('note').textContent).toBe(words));
    expect(at('photos').children).toHaveLength(0);
    expect(at('title').textContent).toBe('Shared album');
    expect(document.title).toBe('Shared album');
  });
