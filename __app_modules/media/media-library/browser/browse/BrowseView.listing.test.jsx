// @vitest-environment jsdom
// Browse item listings: what is known by its cover is a grid of covers; what is looked for by
// name is a list in columns; an episode, a track or a hymn is a line of a table (picture or
// number, name, facts, a sentence), and on a wide screen with a pointer that table has a second
// column that looks at one row.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { BrowseView, aboutLine, fewRows, numberedList } from "./BrowseView.jsx";
import { recentPathOf } from "./shelfModel.js";
import { resetShelfSummaries } from "./shelfSummaries.js";
import { headerArt } from "./browseHeaderModel.js";
import { firstVerse, lookDetails } from "./BrowseLook.jsx";
import { titleAt } from '../household/titleAt.js';
import { NavProvider } from "../shell/NavProvider.jsx";
import { CastTargetProvider } from "../cast/CastTargetProvider.jsx";
import { DaysideAPI } from "../../../../../frontend/src/lib/api.mjs";

vi.mock("../../../../../frontend/src/lib/api.mjs", () => ({ DaysideAPI: vi.fn(), normalizeImageUrl: (url) => url }));
vi.mock("../search/useContentDispatch.js", () => ({
  useContentDispatch: () => ({ dispatchLeafVerb: vi.fn(), playContainerAsQueue: vi.fn(), addContainerToQueue: vi.fn() }),
}));
let INFO = null;
vi.mock("./useContentInfo.js", () => ({ useContentInfo: () => ({ info: INFO, loading: false, error: null, reload: () => {} }) }));
vi.mock("../fleet/useFleetContext.js", () => ({ useFleetContext: () => ({ devices: [] }) }));
vi.mock("@/lib/ui/dismiss/useDismissLayer.js", () => ({ useDismissLayer: () => {} }));
vi.mock("../cast/DispatchTargetPicker.jsx", () => ({ DispatchTargetPicker: () => null }));

const film = (n, title, about) => ({ id: `plex:${n}`, title, type: 'movie', itemType: 'leaf', duration: 5400, thumbnail: `/poster-${n}.jpg`, episodeDescription: about, art: { shape: 'tall' } });
const track = (n, title, extra = {}) => ({ id: `plex:9${n}`, title, type: 'track', itemType: 'leaf', itemIndex: n, duration: 240, thumbnail: '/cover.jpg', artist: 'ABBA', albumArtist: 'ABBA', terms: { ordinal: `Track ${n} of 3` }, ...extra });
const part = (n, title, about, extra = {}) => ({ ...film(n, title, about), type: 'episode', art: { shape: 'landscape' }, ...extra });
const LIBRARY = { path: 'plex/library/sections/6/all', label: 'Movies' };
const PARTS = { path: 'program/evening', label: 'Evening' };
const ANSWERS = {
  'api/v1/list/program/evening/expand?take=50': { items: [part(1, 'Abe', 'A boy cooks.'), part(2, 'About Time', 'A man travels in time.', { year: 1927, studio: 'Fox' }), ...[3, 4, 5, 6, 7, 8].map((n) => part(n, `Part ${n}`, null))], total: 8 },
  'api/v1/list/plex/library/sections/6/all/expand?take=50': { items: [film(1, 'Abe', 'A boy cooks.'), film(2, 'About Time', 'A man travels in time.'), ...[3, 4, 5, 6, 7, 8].map((n) => film(n, `Film ${n}`, null))], total: 8 },
  'api/v1/list/plex/library/sections/6/recentlyAdded?take=14': { items: [film(21, 'Digger', 'A dog digs.'), film(22, 'Hershey', 'A man makes chocolate.')], total: 97 },
  'api/v1/list/plex/library/sections/7/all/expand?take=50': { items: [film(31, 'Hamlet', 'A prince delays.'), film(32, 'Macbeth', 'A thane climbs.')], total: 2 },
  'api/v1/list/plex/library/sections/7/recentlyAdded?take=14': { items: [], total: 0 },
  'api/v1/list/singalong/long/expand?take=50': { items: Array.from({ length: 50 }, (_, i) => ({ id: `singalong:long/${i + 1}`, title: `Hymn ${i + 1}`, itemType: 'leaf', itemIndex: i + 1, duration: 240, thumbnail: '/hymn.jpg', terms: { ordinal: `Hymn ${i + 1}` } })), total: 412 },
  'api/v1/list/plex/151421/expand?take=50': { items: [track(1, 'Dancing Queen'), track(2, 'Mamma Mia'), track(3, 'Fernando', { artist: 'Frida' })], total: 3 },
};

function show(props, { wide = false } = {}) {
  vi.stubGlobal('matchMedia', (query) => Object.assign(new EventTarget(), {
    matches: wide && /min-width: 1200px/.test(query), media: query, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
  }));
  return render(
    <MantineProvider><CastTargetProvider><NavProvider>
      <div data-testid="scroll-host"><BrowseView {...props} /></div>
    </NavProvider></CastTargetProvider></MantineProvider>,
  );
}

beforeEach(() => {
  INFO = null;
  resetShelfSummaries();
  localStorage.clear();
  window.history.replaceState(null, '', '/library/catalog');
  DaysideAPI.mockReset();
  DaysideAPI.mockImplementation(async (url) => {
    if (!(url in ANSWERS)) throw new Error(`no answer for ${url}`);
    return ANSWERS[url];
  });
});

describe('Browse item listings', () => {
  it('films are a grid of covers in one frame: under each its name and what tells it from the others, and no second column', async () => {
    show(LIBRARY, { wide: true });
    const row = await screen.findByTestId('browse-row-plex:1');
    expect(row).toHaveClass('browse-row--item');
    expect(row.closest('ul')).toHaveClass('browse-list--covers');
    expect(row.closest('ul')).toHaveAttribute('data-art-frame', 'tall');
    expect(row.querySelector('.art-frame')).toHaveAttribute('data-art-frame', 'tall');
    expect(row).toHaveTextContent('Abe');
    expect(row.querySelector('.browse-row-facts')).toHaveTextContent(/^1 hr 30 min$/);
    expect(row.querySelector('.browse-row-about')).toBeNull();
    expect(screen.queryByTestId('browse-look')).toBeNull();
    // Its ▶ and ⋮ are still there (shown by the stylesheet on hover, focus or touch).
    expect(within(row).getByTestId('result-play-all-plex:1')).toBeInTheDocument();
    expect(within(row).getByTestId('result-more-plex:1')).toBeInTheDocument();
  });

  it('a wide picture among posters stands whole in the same frame', async () => {
    ANSWERS['api/v1/list/plex/77/expand?take=50'] = { items: [film(1, 'a'), film(2, 'b'), { ...film(3, 'c'), art: { shape: 'landscape' } }], total: 3 };
    show({ path: 'plex/77', label: 'Mixed' });
    const row = await screen.findByTestId('browse-row-plex:3');
    expect(row.querySelector('.art-frame')).toHaveAttribute('data-art-frame', 'tall');
  });

  it('gives mixed game boxes the list’s one frame, each box shown whole', async () => {
    const shapes = ['landscape', 'square', 'tall', 'square', 'landscape', 'square', 'tall', 'square'];
    const items = shapes.map((shape, i) => ({
      id: `retroarch:c/${i}`, title: `Game ${i}`, type: 'game', itemType: 'leaf', thumbnail: `/box-${i}.png`, art: { shape, fit: 'whole' },
    }));
    ANSWERS['api/v1/list/retroarch/c/expand?take=50'] = { items, total: items.length };
    show({ path: 'retroarch/c', label: 'All Games' }, { wide: true });
    for (const item of items) {
      const row = await screen.findByTestId(`browse-row-${item.id}`);
      expect(row.querySelector('.art-frame')).toHaveAttribute('data-art-frame', 'square');
      expect(row.querySelector('.art-frame')).toHaveAttribute('data-art-fit', 'whole');
    }
  });

  it('playlists are a list of names, in columns', async () => {
    ANSWERS['api/v1/list/plex/playlists/expand?take=50'] = { items: Array.from({ length: 9 }, (_, i) => ({ id: `plex:4${i}`, title: `Mix ${i}`, type: 'playlist', itemType: 'container', childCount: 10, thumbnail: '/m.jpg', art: { shape: 'square' } })), total: 9 };
    show({ path: 'plex/playlists', label: 'Playlists' }, { wide: true });
    const row = await screen.findByTestId('browse-row-plex:41');
    expect(row.closest('ul')).toHaveClass('browse-list--items', 'browse-list--columns');
    expect(row.querySelector('.browse-row-facts')).toHaveTextContent('Playlist · 10');
    expect(screen.queryByTestId('browse-look')).toBeNull();
  });

  it('rows that share one picture lead with their number and keep only their length (and an artist who is not the album\'s)', async () => {
    show({ path: 'plex/151421', label: 'Gold' });
    const row = await screen.findByTestId('browse-row-plex:91');
    expect(row).toHaveClass('browse-row--numbered');
    expect(row.querySelector('img')).toBeNull();
    expect(row.querySelector('.browse-row-number')).toHaveTextContent('1');
    expect(row.querySelector('.browse-row-facts')).toHaveTextContent(/^4 min$/);
    expect(row.querySelector('.browse-row-note')).toBeNull();
    expect(screen.getByTestId('browse-row-plex:93').querySelector('.browse-row-note')).toHaveTextContent('Frida');
    // All of it is on its first page: two columns, read down.
    expect(row.closest('ul')).toHaveClass('browse-list--numbered', 'browse-list--down');
  });

  it('has no second column on a narrow screen or on touch', async () => {
    show(PARTS);
    await screen.findByTestId('browse-row-plex:1');
    expect(screen.queryByTestId('browse-look')).toBeNull();
  });

  it('on a wide screen with a pointer the second column looks at the first row, then at the row pointed at or focused', async () => {
    show(PARTS, { wide: true });
    const row = await screen.findByTestId('browse-row-plex:1');
    expect(row.querySelector('.browse-row-about')).toHaveTextContent('A boy cooks.');
    const look = screen.getByTestId('browse-look');
    expect(within(look).getByTestId('browse-look-title')).toHaveTextContent('Abe');
    expect(look).toHaveTextContent('A boy cooks.');
    expect(row).toHaveClass('browse-row--looked');
    fireEvent.pointerEnter(screen.getByTestId('browse-row-plex:2'));
    expect(within(screen.getByTestId('browse-look')).getByTestId('browse-look-title')).toHaveTextContent('About Time');
    expect(screen.getByTestId('browse-row-plex:2')).toHaveClass('browse-row--looked');
    // Its poster and the facts the row has no room for.
    expect(screen.getByTestId('browse-look').querySelector('img')).toHaveAttribute('src', '/poster-2.jpg');
    expect(screen.getByTestId('browse-look')).toHaveTextContent('Year1927');
    expect(screen.getByTestId('browse-look')).toHaveTextContent('StudioFox');
    fireEvent.focus(screen.getByTestId('browse-open-plex:1'));
    expect(within(screen.getByTestId('browse-look')).getByTestId('browse-look-title')).toHaveTextContent('Abe');
    expect(within(screen.getByTestId('browse-look')).getByTestId('browse-look-open')).toHaveTextContent('Open details');
  });

  it('a short numbered list has no second column (it is two columns itself); a long one has, and says the row\'s place', async () => {
    const short = show({ path: 'plex/151421', label: 'Gold' }, { wide: true });
    await screen.findByTestId('browse-row-plex:91');
    expect(screen.queryByTestId('browse-look')).toBeNull();
    short.unmount();
    show({ path: 'singalong/long', label: 'Hymns' }, { wide: true });
    const row = await screen.findByTestId('browse-row-singalong:long/1');
    expect(row.closest('ul')).toHaveClass('browse-list--numbered');
    expect(row.closest('ul')).not.toHaveClass('browse-list--down');
    expect(screen.getByTestId('browse-look')).toHaveTextContent('Hymn 1');
    // The picture every row shares is the header's: the look does not repeat it.
    expect(screen.getByTestId('browse-look').querySelector('img')).toBeNull();
  });

  it('a text\'s look shows its first verse once the pointer has rested on it', async () => {
    ANSWERS['api/v1/list/singalong/texts/expand?take=50'] = { items: Array.from({ length: 50 }, (_, i) => ({ id: `singalong:texts/${i + 1}`, title: `Hymn ${i + 1}`, itemType: 'leaf', itemIndex: i + 1, duration: 240, thumbnail: '/hymn.jpg', metadata: { textKind: 'hymn' } })), total: 412 };
    INFO = { id: 'singalong:texts/1', title: 'Hymn 1', capabilities: ['listable'], metadata: { verses: [['The morning breaks', 'the shadows flee'], ['Second verse']] } };
    show({ path: 'singalong/texts', label: 'Hymns' }, { wide: true });
    await screen.findByTestId('browse-row-singalong:texts/1');
    const verse = await screen.findByTestId('browse-look-verse');
    expect(verse).toHaveTextContent('The morning breaks');
    expect(verse).not.toHaveTextContent('Second verse');
  });

  // Answers that do not come while the test looks, and do after it, so they hold up no later read.
  let late = Promise.withResolvers();
  afterEach(() => { late.resolve({ items: [], total: 0 }); late = Promise.withResolvers(); });
  const slow = (part) => DaysideAPI.mockImplementation((url) => (url.includes(part) ? late.promise : Promise.resolve(ANSWERS[url] ?? { items: [] })));

  it('a library stands in its own shape while it is read: latest arrivals, letters, then rows', () => {
    slow('list/');
    show(LIBRARY);
    const shape = screen.getByTestId('browse-view-loading');
    // One row of the grid; the stylesheet leaves out what is past its end.
    expect(shape.querySelectorAll('.browse-recent .browse-row--item')).toHaveLength(14);
    expect(shape.querySelector('.browse-all .browse-section-head .browse-letters-open')).not.toBeNull();
    expect(shape.querySelectorAll('.browse-all .browse-list--covers .browse-row--item')).toHaveLength(28);
    expect(shape.querySelector('.browse-look')).toBeNull();
    expect(screen.queryByTestId('browse-empty')).toBeNull();
  });

  it('on a wide screen the shape has the index column beside the grid, or the look beside a table', () => {
    slow('list/');
    const { unmount } = show(LIBRARY, { wide: true });
    const listing = screen.getByTestId('browse-view-loading').querySelector('.browse-listing--indexed');
    expect(listing.querySelector('.browse-letters--column')).not.toBeNull();
    expect(listing.querySelector('.browse-look')).toBeNull();
    unmount();
    show(PARTS, { wide: true });
    expect(screen.getByTestId('browse-view-loading').querySelector('.browse-listing > .browse-look')).not.toBeNull();
  });

  it.each([[401, /^Sign in to see this listSign in$/], [403, /^This browser can’t see this list$/]])('a list that was refused (%s) is not one that failed', async (status, said) => {
    DaysideAPI.mockImplementation(async (url) => { if (url.includes('/all/')) throw Object.assign(new Error('no'), { status }); return ANSWERS[url]; });
    show(LIBRARY);
    expect(within(await screen.findByTestId('browse-view-error')).getByRole('alert')).toHaveTextContent(said);
  });

  it('a list that could not be read keeps its space, says so, and Retry reads it again', async () => {
    DaysideAPI.mockImplementation(async (url) => { if (url.includes('/all/')) throw new Error('down'); return ANSWERS[url]; });
    show(LIBRARY);
    const failed = await screen.findByTestId('browse-view-error');
    expect(within(failed).getByRole('alert')).toHaveTextContent('Couldn’t load this list');
    expect(failed.querySelectorAll('.browse-all .browse-list--covers .browse-row--item')).toHaveLength(28);
    expect(screen.queryByTestId('browse-empty')).toBeNull();
    DaysideAPI.mockImplementation(async (url) => ANSWERS[url]);
    fireEvent.click(within(failed).getByRole('button', { name: 'Retry' }));
    await screen.findByTestId('browse-row-plex:1');
  });

  it('holds the place of the letters until they are known', async () => {
    slow('firstCharacter');
    show(LIBRARY);
    await screen.findByTestId('browse-row-plex:1');
    expect(screen.getByTestId('browse-all').querySelector('.browse-section-head .browse-letters-open')).toHaveAttribute('aria-hidden', 'true');
    // The rows say their own letters: their headings do not push them down later.
    expect(screen.getByTestId('browse-all').querySelector('.browse-letter')).not.toBeNull();
  });

  it('holds the room of a text\'s first verse until it is read', async () => {
    ANSWERS['api/v1/list/singalong/texts/expand?take=50'] = { items: Array.from({ length: 50 }, (_, i) => ({ id: `singalong:texts/${i + 1}`, title: `Hymn ${i + 1}`, itemType: 'leaf', itemIndex: i + 1, thumbnail: '/hymn.jpg', metadata: { textKind: 'hymn' } })), total: 412 };
    slow('info/singalong/texts/1');
    show({ path: 'singalong/texts', label: 'Hymns' }, { wide: true });
    const look = await screen.findByTestId('browse-look');
    expect(look.querySelector('.browse-look__verse[aria-hidden="true"]')).not.toBeNull();
    expect(screen.queryByTestId('browse-look-verse')).toBeNull();
  });

  it('reserves Recently added while it loads', async () => {
    slow('recentlyAdded');
    show({ path: 'plex/library/sections/6/all', label: 'Movies' });
    await screen.findByTestId('browse-row-plex:1');
    expect(screen.getByLabelText('Recently added')).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByLabelText('Recently added').querySelectorAll('.browse-list--covers .browse-row--item')).toHaveLength(14);
  });

  it('a library opens with its latest arrivals, one row of them, then all of it under its count', async () => {
    show({ path: 'plex/library/sections/6/all', label: 'Movies' });
    const recent = await screen.findByTestId('browse-recent');
    expect(recent).toHaveTextContent('Recently added');
    expect(within(recent).getByTestId('browse-row-plex:21').closest('ul')).toHaveClass('browse-list--covers');
    expect(within(recent).getAllByRole('listitem')).toHaveLength(2);
    const all = screen.getByTestId('browse-all');
    expect(all).toHaveTextContent('All (8)');
    expect(within(all).getByTestId('browse-row-plex:1')).toBeInTheDocument();
  });

  it('a library with nothing recent, or with a handful in all, has no such lead', async () => {
    show({ path: 'plex/library/sections/7/all', label: 'Stage' }, { wide: true });
    const row = await screen.findByTestId('browse-row-plex:31');
    expect(row.closest('ul')).toHaveClass('browse-list--covers');
    expect(screen.queryByTestId('browse-recent')).toBeNull();
  });

  it('a handful of pictured rows not known by their covers (a show\'s seasons) are larger rows, with no second column', async () => {
    ANSWERS['api/v1/list/plex/55/expand?take=50'] = { items: [1, 2].map((n) => ({ ...film(n, `Season ${n}`, 'About it.'), type: 'season', itemType: 'container' })), total: 2 };
    show({ path: 'plex/55', label: 'Show' }, { wide: true });
    const row = await screen.findByTestId('browse-row-plex:1');
    expect(row.closest('ul')).toHaveClass('browse-list--few');
    expect(screen.queryByTestId('browse-look')).toBeNull();
  });

  it('a row says which title it is, so its menu opens anywhere on it', async () => {
    show({ path: 'plex/library/sections/6/all', label: 'Movies' });
    const row = await screen.findByTestId('browse-row-plex:1');
    expect(titleAt(row).item.id).toBe('plex:1');
  });

  it('a picture that will not load leaves the icon of its kind in its place, in the row and in the look', async () => {
    show(PARTS, { wide: true });
    const row = await screen.findByTestId('browse-row-plex:1');
    expect(row.querySelector('img')).toHaveAttribute('src', '/poster-1.jpg');
    fireEvent.error(row.querySelector('img'));
    expect(row.querySelector('img')).toBeNull();
    expect(row.querySelector('.art-frame__sign svg')).not.toBeNull();
    // The frame keeps the shape of its list.
    expect(row.querySelector('.art-frame')).toHaveAttribute('data-art-frame', 'landscape');
    const look = screen.getByTestId('browse-look');
    fireEvent.error(look.querySelector('img'));
    expect(look.querySelector('img')).toBeNull();
    expect(within(look).getByTestId('browse-look-art').querySelector('svg')).not.toBeNull();
  });

  it('a library with letters has a jump index: one button beside its name opens the letters, and each letter is named where it starts', async () => {
    ANSWERS['api/v1/list/plex/library/sections/6/firstCharacter?take=50'] = { items: ['#', 'A', 'F'].map((title) => ({ id: `plex:${title}`, title, itemType: 'leaf' })), total: 3 };
    try {
      show({ path: 'plex/library/sections/6/all', label: 'Movies' });
      const button = await screen.findByRole('button', { name: 'Jump to a letter' });
      expect(button).toHaveTextContent('A–Z');
      expect(screen.queryByTestId('browse-letters')).toBeNull();
      fireEvent.click(button);
      const index = within(screen.getByRole('dialog', { name: 'Jump to a letter' })).getByTestId('browse-letters');
      expect(within(index).getAllByRole('button').map((b) => b.textContent)).toEqual(['#', 'A', 'F']);
      // "Abe" starts A, "Film 3" starts F; "About Time" is under A.
      expect(screen.getByTestId('browse-letter-A').nextElementSibling).toBe(screen.getByTestId('browse-row-plex:1'));
      expect(screen.getByTestId('browse-letter-F').nextElementSibling).toBe(screen.getByTestId('browse-row-plex:3'));
      expect(screen.queryByTestId('browse-letter-#')).toBeNull();
      // Resting on a letter reads its page ahead.
      const asked = () => DaysideAPI.mock.calls.map(([url]) => url).filter((url) => url.includes('firstCharacter/F'));
      expect(asked()).toEqual([]);
      fireEvent.pointerEnter(screen.getByTestId('browse-letter-link-F'));
      expect(asked().some((url) => url.startsWith('api/v1/list/plex/library/sections/6/firstCharacter/F/expand'))).toBe(true);
      // A letter opens its own page.
      fireEvent.click(screen.getByTestId('browse-letter-link-F'));
      expect(window.location.pathname).toBe('/library/catalog/plex/library/sections/6/firstCharacter/F');
      expect(screen.queryByRole('dialog')).toBeNull();
    } finally {
      delete ANSWERS['api/v1/list/plex/library/sections/6/firstCharacter?take=50'];
    }
  });

  it('on a wide screen the index is a column beside the rows that marks the letter being read; a letter\'s page marks its own', async () => {
    ANSWERS['api/v1/list/plex/library/sections/6/firstCharacter?take=50'] = { items: ['A', 'F'].map((title) => ({ id: `plex:${title}`, title, itemType: 'leaf' })), total: 2 };
    ANSWERS['api/v1/list/plex/library/sections/6/firstCharacter/F/expand?take=50'] = { items: [3, 4, 5, 6, 7, 8, 9].map((n) => film(n, `Film ${n}`, null)), total: 7 };
    try {
      const all = show({ path: 'plex/library/sections/6/all', label: 'Movies' }, { wide: true });
      const index = await screen.findByTestId('browse-letters');
      expect(index).toHaveClass('browse-letters--column');
      expect(index.closest('.browse-listing')).toHaveClass('browse-listing--indexed');
      // The letters can be there before the rows that say which one is being read.
      await waitFor(() => expect(screen.getByTestId('browse-letter-link-A')).toHaveAttribute('aria-current', 'true'));
      // Scrolled until the first row in view is one under F.
      vi.stubGlobal('requestAnimationFrame', (run) => { run(); return 0; });
      for (const n of [1, 2, 3]) screen.getByTestId(`browse-row-plex:${n}`).getBoundingClientRect = () => ({ top: -100, bottom: -1 });
      fireEvent.scroll(screen.getByTestId('scroll-host'));
      expect(screen.getByTestId('browse-letter-link-F')).toHaveAttribute('aria-current', 'true');
      expect(screen.getByTestId('browse-letter-link-A')).not.toHaveAttribute('aria-current');
      all.unmount();
      show({ path: 'plex/library/sections/6/firstCharacter/F' }, { wide: true });
      await screen.findByTestId('browse-row-plex:3');
      expect(screen.getByTestId('browse-all')).toHaveTextContent('F (7)');
      expect(screen.getByTestId('browse-crumb-current')).toHaveTextContent('F');
      await waitFor(() => expect(screen.getByTestId('browse-letter-link-F')).toHaveAttribute('aria-current', 'true'));
      // One letter: no letter headings in its list.
      expect(screen.queryByTestId('browse-letter-F')).toBeNull();
    } finally {
      delete ANSWERS['api/v1/list/plex/library/sections/6/firstCharacter?take=50'];
      delete ANSWERS['api/v1/list/plex/library/sections/6/firstCharacter/F/expand?take=50'];
    }
  });

  it('a page whose info says only that it lists (a hymnbook opened by its address) has a header', async () => {
    INFO = { id: 'singalong:hymn', title: 'Hymns', capabilities: ['displayable', 'listable', 'queueable'], thumbnail: '/hymn.jpg' };
    ANSWERS['api/v1/list/singalong/hymn/expand?take=50'] = { items: [{ id: 'singalong:hymn/1', title: 'The Morning Breaks', itemType: 'leaf', itemIndex: 1, duration: 240, thumbnail: '/hymn.jpg' }, { id: 'singalong:hymn/2', title: 'The Spirit of God', itemType: 'leaf', itemIndex: 2, duration: 300, thumbnail: '/hymn.jpg' }], total: 2 };
    show({ path: 'singalong/hymn' });
    expect(await screen.findByTestId('browse-header-title')).toHaveTextContent('Hymns');
    expect(screen.getByTestId('browse-dispatch-play')).toBeInTheDocument();
  });
});

describe('listing helpers', () => {
  it('numberedList: only leaves that all share one picture and carry a number', () => {
    expect(numberedList([track(1, 'a'), track(2, 'b')])).toBe(true);
    expect(numberedList([track(1, 'a')])).toBe(false);
    expect(numberedList([track(1, 'a'), { ...track(2, 'b'), thumbnail: '/other.jpg' }])).toBe(false);
    expect(numberedList([film(1, 'a'), film(2, 'b')])).toBe(false);
  });
  it('fewRows: up to six rows that all have a picture', () => {
    expect(fewRows([film(1, 'a'), film(2, 'b')])).toBe(true);
    expect(fewRows(Array.from({ length: 7 }, (_, i) => film(i, 'x')))).toBe(false);
    expect(fewRows([film(1, 'a'), { id: 'x', title: 'no picture' }])).toBe(false);
    expect(fewRows([])).toBe(false);
  });
  it('recentPathOf: a library\'s latest arrivals; nothing for any other page', () => {
    expect(recentPathOf('plex/library/sections/6/all')).toBe('plex/library/sections/6/recentlyAdded');
    expect(recentPathOf('plex/347773')).toBeNull();
    expect(recentPathOf('')).toBeNull();
  });
  it('firstVerse: the first verse\'s lines, eight at most; lookDetails: only the facts a row has', () => {
    expect(firstVerse({ metadata: { verses: [['One', ' ', 'Two'], ['Three']] } })).toEqual(['One', 'Two']);
    expect(firstVerse({ metadata: { verses: [Array.from({ length: 12 }, (_, i) => `Line ${i}`)] } })).toHaveLength(8);
    expect(firstVerse({ metadata: {} })).toBeNull();
    expect(lookDetails({ year: 1927, studio: '' })).toEqual([['Year', '1927']]);
    expect(lookDetails({})).toEqual([]);
  });
  it('aboutLine: the description, else the tagline, else nothing', () => {
    expect(aboutLine({ episodeDescription: ' A boy cooks. ', tagline: 'x' })).toBe('A boy cooks.');
    expect(aboutLine({ tagline: 'Soon.' })).toBe('Soon.');
    expect(aboutLine({})).toBeNull();
  });
  it('headerArt: a library has no picture of its own (the server\'s stock drawing is not shown)', () => {
    expect(headerArt({ thumbnail: '/api/v1/proxy/plex/:/resources/movie.png' })).toBeNull();
    expect(headerArt({ thumbnail: '/api/v1/proxy/plex/library/metadata/1/thumb/2' })).toBe('/api/v1/proxy/plex/library/metadata/1/thumb/2');
  });
});
