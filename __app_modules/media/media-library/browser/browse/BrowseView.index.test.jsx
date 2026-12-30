// @vitest-environment jsdom
// The Browse index pages: the root lists the featured source's libraries by
// kind, says what each shelf holds, and names the other sources on one line
// that leads to their own page; that page ends with the sources that list nothing.
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { BrowseView } from "./BrowseView.jsx";
import { NavProvider } from "../shell/NavProvider.jsx";
import { CastTargetProvider } from "../cast/CastTargetProvider.jsx";
import { DaysideAPI } from "../../../../../frontend/src/lib/api.mjs";
import { resetShelfSummaries } from "./shelfSummaries.js";
import { PublicAuthContext } from '../../../../../frontend/src/modules/Auth/PublicAuthContext.jsx';
import { notifySessionChange } from '../../../../../frontend/src/lib/auth.js';

vi.mock("../../../../../frontend/src/lib/api.mjs", () => ({ DaysideAPI: vi.fn() }));
vi.mock("../search/useContentDispatch.js", () => ({
  useContentDispatch: () => ({ dispatchLeafVerb: vi.fn(), playContainerAsQueue: vi.fn(), addContainerToQueue: vi.fn() }),
}));
vi.mock("./useContentInfo.js", () => ({ useContentInfo: () => ({ info: null, loading: false, error: null, reload: () => {} }) }));
vi.mock("../fleet/useFleetContext.js", () => ({ useFleetContext: () => ({ devices: [] }) }));
vi.mock("@/lib/ui/dismiss/useDismissLayer.js", () => ({ useDismissLayer: () => {} }));
vi.mock("../cast/DispatchTargetPicker.jsx", () => ({ DispatchTargetPicker: () => null }));

const library = (n, title, type) => ({ id: `plex:library/sections/${n}/all`, title, type, itemType: 'container', sourceType: 'librarySection' });
const LIBRARIES = [library(6, 'Movies', 'movie'), library(8, 'TV Shows', 'show')];
const ANSWERS = {
  'api/v1/list/?take=50': { items: [{ id: 'files:', title: 'files', itemType: 'container' }, { id: 'app:', title: 'app', itemType: 'container' }, { id: 'singalong:', title: 'singalong', itemType: 'container' }, { id: 'plex:', title: 'plex', itemType: 'container' }], total: 4 },
  'api/v1/list/plex?take=50': { items: LIBRARIES, total: 2 },
  'api/v1/list/plex?take=3': { items: LIBRARIES, total: 2 },
  'api/v1/list/app?take=3': { items: [{ title: 'Webcam', itemType: 'item' }, { title: 'Video Call', itemType: 'item' }], total: 15 },
  'api/v1/list/files?take=3': { items: [], total: 0 },
  'api/v1/list/singalong?take=50': { items: [{ id: 'singalong:hymn', title: 'Hymns', itemType: 'container' }, { id: 'singalong:primary', title: 'Primary Songs', itemType: 'container' }], total: 2 },
  'api/v1/list/files?take=50': { items: [], total: 0 },
  'api/v1/list/singalong?take=3': { items: [{ id: 'singalong:hymn', title: 'Hymns', itemType: 'container' }, { id: 'singalong:primary', title: 'Primary Songs', itemType: 'container' }], total: 2 },
  'api/v1/list/plex/library/sections/6/all?take=3': { items: [{ title: 'Abe', thumbnail: '/abe.jpg' }, { title: 'About Time', thumbnail: '/about-time.jpg' }], total: 3656 },
  'api/v1/list/plex/library/sections/8/all?take=3': { items: [{ title: 'Adolescence' }], total: 247 },
};

const page = (props, person) => (
  <PublicAuthContext.Provider value={{ data: {}, owner: person && JSON.stringify(['home', person]) }}>
    <MantineProvider><CastTargetProvider><NavProvider>
      <div data-testid="scroll-host"><BrowseView {...props} /></div>
    </NavProvider></CastTargetProvider></MantineProvider>
  </PublicAuthContext.Provider>
);
const show = (props, person = 'person-1') => render(page(props, person));

beforeEach(() => {
  resetShelfSummaries();
  vi.stubGlobal('matchMedia', (query) => Object.assign(new EventTarget(), { matches: false, media: query, addListener() {}, removeListener() {} }));
  localStorage.clear();
  window.history.replaceState(null, '', '/media?view=browse');
  DaysideAPI.mockReset();
  DaysideAPI.mockImplementation(async (url) => {
    if (!(url in ANSWERS)) throw new Error(`no answer for ${url}`);
    return ANSWERS[url];
  });
});

describe('Browse index pages', () => {
  it('the root has no trail, and no trail starts at another menu page', async () => {
    const { unmount } = show({ path: '' });
    await screen.findByTestId('browse-featured');
    expect(screen.queryByRole('navigation', { name: 'Breadcrumb' })).toBeNull();
    unmount();
    show({ path: 'singalong/hymn', label: 'Hymns', breadcrumbs: [{ path: '', label: 'Catalog' }] });
    expect(screen.getByRole('navigation', { name: 'Breadcrumb' })).toHaveTextContent(/^Catalog\/Hymns$/);
  });

  it('the root is "Catalog": the featured source first with its libraries by kind, each with a count', async () => {
    show({ path: '' });
    expect(await screen.findByTestId('browse-page-title')).toHaveTextContent('Catalog');
    const featured = await screen.findByTestId('browse-featured');
    await within(featured).findByTestId('browse-group-films');
    expect(within(featured).getByTestId('browse-open-plex:')).toHaveTextContent('Movies & TV');
    expect(within(featured).getByTestId('browse-row-count-plex:')).toHaveTextContent('2 libraries');
    expect(within(screen.getByTestId('browse-group-films')).getByTestId('browse-open-plex:library/sections/6/all')).toHaveTextContent('Movies');
    expect(within(screen.getByTestId('browse-group-series')).getByTestId('browse-open-plex:library/sections/8/all')).toHaveTextContent('TV Shows');
    await waitFor(() => expect(screen.getByTestId('browse-row-count-plex:library/sections/6/all')).toHaveTextContent('3,656'));
    expect(screen.getByTestId('browse-open-plex:library/sections/6/all')).toHaveTextContent('Abe, About Time');
  });

  it('the general library of a kind leads it: a larger row of words, its count and its first titles, with no pictures', async () => {
    show({ path: 'plex', label: 'Movies & TV' });
    const row = await screen.findByTestId('browse-row-plex:library/sections/6/all');
    expect(row).toHaveClass('browse-row--lead');
    // The count and the first titles are part of the row's own link.
    const open = screen.getByTestId('browse-open-plex:library/sections/6/all');
    await waitFor(() => expect(within(open).getByTestId('browse-row-count-plex:library/sections/6/all')).toHaveTextContent('3,656'));
    expect(open).toHaveTextContent('Abe, About Time');
    expect(row.querySelector('img')).toBeNull();
  });

  it('the other sources wait behind one line that names the ones that hold something; it leads to their page', async () => {
    show({ path: '' });
    const line = await screen.findByTestId('browse-sources-open');
    await waitFor(() => expect(line).toHaveTextContent('Other sources' + 'Sing-along, Apps'));
    // No source is a row of the root itself.
    expect(screen.queryByTestId('browse-open-app:')).toBeNull();
    fireEvent.click(line);
    expect(new URLSearchParams(window.location.search).get('path')).toBe('sources');
  });

  it('books and magazines are a band beside the featured libraries, by names people use, and not among the other sources', async () => {
    const list = (id, title) => ({ id, title, itemType: 'container' });
    const answers = {
      ...ANSWERS,
      'api/v1/list/?take=50': { items: [...ANSWERS['api/v1/list/?take=50'].items, list('komga:', 'komga'), list('abs:', 'abs')], total: 6 },
      'api/v1/list/abs?take=3': { items: [list('abs:lib:a', 'Audiobooks'), list('abs:lib:b', 'Books')], total: 2 },
      'api/v1/list/komga?take=3': { items: [list('komga:lib:c', 'Comics'), list('komga:lib:p', 'Periodicals')], total: 2 },
    };
    DaysideAPI.mockImplementation(async (url) => { if (!(url in answers)) throw new Error(`no answer for ${url}`); return answers[url]; });
    show({ path: '' });
    const band = await screen.findByTestId('browse-group-reading');
    expect(band).toHaveTextContent('Books and magazines');
    await waitFor(() => expect(within(band).getByTestId('browse-open-komga:')).toHaveTextContent('Comics, Periodicals'));
    expect(within(band).getByTestId('browse-open-komga:')).toHaveTextContent('Magazines & comics');
    expect(within(band).getByTestId('browse-open-abs:')).toHaveTextContent('Books');
    await waitFor(() => expect(screen.getByTestId('browse-sources-open')).toHaveTextContent('Other sourcesSing-along, Apps'));
  });

  it('the magazines page goes by its name and offers nothing to play', async () => {
    const answers = { ...ANSWERS, 'api/v1/list/komga?take=50': { items: [{ id: 'komga:lib:c', title: 'Comics', itemType: 'container' }], total: 1 } };
    DaysideAPI.mockImplementation(async (url) => answers[url] ?? { items: [], total: 0 });
    show({ path: 'komga', containerItem: { id: 'komga:', title: 'komga', itemType: 'container' } });
    expect(await screen.findByTestId('browse-page-title')).toHaveTextContent('Magazines & comics');
    await screen.findByText('Comics');
    expect(screen.queryByText(/^Play/)).toBeNull();
    expect(screen.queryByText('Shuffle')).toBeNull();
  });

  it('Back from the other sources returns focus to their line', async () => {
    show({ path: '', focusedId: 'other-sources' });
    const line = await screen.findByTestId('browse-sources-open');
    await waitFor(() => expect(line).toHaveFocus());
  });

  it('the other sources page: a table by use, each source with its count and first titles', async () => {
    show({ path: 'sources' });
    expect(await screen.findByTestId('browse-page-title')).toHaveTextContent('Other sources');
    expect(screen.getByTestId('browse-crumb-parent-0')).toHaveTextContent('Catalog');
    const apps = await screen.findByTestId('browse-source-group-play');
    expect(apps).toHaveTextContent('Games and apps');
    await waitFor(() => expect(screen.getByTestId('browse-row-count-app:')).toHaveTextContent('15 apps'));
    expect(screen.getByTestId('browse-open-app:')).toHaveTextContent('Webcam, Video Call');
    // The featured source is the root's own; it is not listed again.
    expect(screen.queryByTestId('browse-open-plex:')).toBeNull();
    // The row keeps its menu.
    expect(screen.getByTestId('result-more-app:')).toBeInTheDocument();
  });

  it('a source small enough to list whole has its folders as links; a larger one does not', async () => {
    show({ path: 'sources' });
    const hymns = await screen.findByTestId('browse-first-singalong:hymn');
    expect(hymns).toHaveTextContent('Hymns');
    expect(screen.getByTestId('browse-first-singalong:primary')).toHaveTextContent('Primary Songs');
    await waitFor(() => expect(screen.getByTestId('browse-row-count-app:')).toHaveTextContent('15 apps'));
    expect(screen.queryByText('Webcam', { selector: '.browse-source-first__link' })).toBeNull();
    fireEvent.click(hymns);
    expect(new URLSearchParams(window.location.search).get('path')).toBe('singalong/hymn');
  });

  it('a source with nothing ends the page as a name, still a link', async () => {
    show({ path: 'sources' });
    const empty = await screen.findByTestId('browse-empty-shelves');
    expect(empty).toHaveTextContent('Connected, nothing listed');
    expect(within(empty).getByTestId('browse-open-files:')).toHaveTextContent('Local files');
    expect(within(empty).queryByTestId('browse-open-app:')).toBeNull();
  });

  it('a source that could not be read keeps its row, says so, and still opens', async () => {
    DaysideAPI.mockImplementation(async (url) => {
      if (url === 'api/v1/list/app?take=3') throw new Error('500');
      return ANSWERS[url];
    });
    show({ path: 'sources' });
    const app = await screen.findByTestId('browse-row-app:');
    await waitFor(() => expect(app).toHaveTextContent('Couldn’t read this shelf'));
    expect(within(screen.getByTestId('browse-empty-shelves')).queryByTestId('browse-open-app:')).toBeNull();
    fireEvent.click(within(app).getByTestId('browse-open-app:'));
    expect(new URLSearchParams(window.location.search).get('path')).toBe('app/');
  });

  it('a source whose rows are libraries lists them by kind under its own title, and ends with the line to the other sources', async () => {
    show({ path: 'plex', label: 'Movies & TV' });
    expect(await screen.findByTestId('browse-page-title')).toHaveTextContent('Movies & TV');
    expect(await screen.findByTestId('browse-group-films')).toHaveTextContent('Films');
    expect(screen.getByTestId('browse-group-series')).toHaveTextContent('TV Shows');
    // The row keeps its play and its menu.
    expect(screen.getByTestId('result-more-plex:library/sections/6/all')).toBeInTheDocument();
    const line = await screen.findByTestId('browse-sources-open');
    await waitFor(() => expect(line).toHaveTextContent('Sing-along, Apps'));
    fireEvent.click(line);
    expect(new URLSearchParams(window.location.search).get('path')).toBe('sources');
  });

  it("a source's own page has the header's row of controls for the whole source, under its title", async () => {
    show({ path: 'singalong' });
    expect(await screen.findByTestId('browse-page-title')).toHaveTextContent('Sing-along');
    const header = await screen.findByTestId('browse-dispatch-header');
    expect(within(header).getByTestId('browse-dispatch-play')).toBeInTheDocument();
    expect(within(header).getByTestId('browse-dispatch-more')).toBeInTheDocument();
    // The title line above names it: the header does not say it again.
    expect(within(header).queryByTestId('browse-header-title')).toBeNull();
  });

  it('a source with nothing in it has no such row: there is nothing to play', async () => {
    show({ path: 'files' });
    expect(await screen.findByTestId('browse-empty')).toBeInTheDocument();
    expect(screen.queryByTestId('browse-dispatch-header')).toBeNull();
  });

  it('with no featured source the root is the sources table itself, with no line to open', async () => {
    DaysideAPI.mockImplementation(async (url) => {
      if (url === 'api/v1/list/?take=50') return { items: ANSWERS[url].items.filter((row) => row.id !== 'plex:'), total: 3 };
      return ANSWERS[url];
    });
    show({ path: '' });
    expect(await screen.findByTestId('browse-source-groups')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('browse-row-count-app:')).toHaveTextContent('15 apps'));
    expect(screen.queryByTestId('browse-sources-open')).toBeNull();
    expect(await screen.findByTestId('browse-empty-shelves')).toHaveTextContent('Local files');
  });
});

describe('the Catalog while it waits', () => {
  const later = () => { let answer; const promise = new Promise((resolve, reject) => { answer = { resolve, reject }; }); return { promise, ...answer }; };
  const serve = (over) => DaysideAPI.mockImplementation(async (url) => {
    const answer = url in over ? over[url] : ANSWERS[url];
    if (answer === undefined) throw new Error(`no answer for ${url}`);
    if (answer instanceof Error) throw answer;
    return answer;
  });
  const ROOT = 'api/v1/list/?take=50';
  const LIBS = 'api/v1/list/plex?take=50';
  const books = { ...ANSWERS[ROOT], items: [...ANSWERS[ROOT].items, { id: 'abs:', title: 'abs', itemType: 'container' }] };

  it('holds the page itself: its groups, its rows and the other sources, with nothing to focus and no invented name', () => {
    serve({ [ROOT]: later().promise });
    show({ path: '' });
    expect(screen.getByTestId('browse-page-title')).toHaveTextContent('Catalog');
    const shape = screen.getByTestId('browse-view-loading').querySelector('.browse-index');
    expect(shape.closest('[aria-hidden="true"]')).not.toBeNull();
    expect(shape.querySelectorAll('.browse-column')).toHaveLength(2);
    expect([...shape.querySelectorAll('.browse-group-title')].map((h) => h.textContent)).toEqual(['Films', 'Series', 'Audio', 'Books and magazines']);
    expect(shape.querySelectorAll('.browse-row--lead')).toHaveLength(3);
    expect(shape.querySelectorAll('button, a, [tabindex]')).toHaveLength(0);
    for (const row of shape.querySelectorAll('.browse-row--library')) {
      expect(row.textContent.replace(/\u200b/g, '')).toBe('');
      expect(row.querySelector('.browse-row-count .ds-skeleton-line')).not.toBeNull();
      expect(row.querySelector('.browse-row-samples .ds-skeleton-line')).not.toBeNull();
    }
  });

  it('keeps the same shape while the libraries are read, and each row keeps room for its own count', async () => {
    const libs = later();
    const movies = later();
    serve({ [LIBS]: libs.promise, 'api/v1/list/plex/library/sections/6/all?take=3': movies.promise });
    show({ path: '' });
    await screen.findByTestId('browse-open-plex:');
    expect(screen.getByTestId('browse-libraries').querySelectorAll('.browse-group')).toHaveLength(4);
    libs.resolve(ANSWERS[LIBS]);
    const row = await screen.findByTestId('browse-open-plex:library/sections/6/all');
    expect(row.querySelectorAll('.ds-skeleton-line')).toHaveLength(2);
    movies.resolve(ANSWERS['api/v1/list/plex/library/sections/6/all?take=3']);
    await waitFor(() => expect(row).toHaveTextContent('3,656'));
    expect(row.querySelector('.ds-skeleton-line')).toBeNull();
  });

  it('a failed root says so in the space of the page, and Retry reads it again', async () => {
    serve({ [ROOT]: new Error('down') });
    show({ path: '' });
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load the catalog');
    expect(screen.queryByTestId('browse-empty')).toBeNull();
    expect(screen.getByTestId('browse-view-error').querySelectorAll('.browse-group')).toHaveLength(4);
    serve({});
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await screen.findByTestId('browse-group-films');
  });

  it('libraries that fail to read keep their space, and the books beside them stay open', async () => {
    serve({ [ROOT]: books, [LIBS]: new Error('down'), 'api/v1/list/abs?take=3': { items: [{ id: 'abs:a', title: 'Audiobooks', itemType: 'container' }], total: 1 } });
    show({ path: '' });
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load Movies & TV');
    expect(screen.getByTestId('browse-open-abs:')).toBeInTheDocument();
    serve({ [ROOT]: books });
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await screen.findByTestId('browse-group-films');
  });

  it('an empty catalog says there is nothing, which no failure does', async () => {
    serve({ [ROOT]: { items: [], total: 0 } });
    show({ path: '' });
    expect(await screen.findByTestId('browse-empty')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('a library whose count could not be read says so, with no count', async () => {
    serve({ 'api/v1/list/plex/library/sections/6/all?take=3': new Error('down') });
    show({ path: '' });
    const row = await screen.findByTestId('browse-open-plex:library/sections/6/all');
    await waitFor(() => expect(row.querySelector('.ds-skeleton-line')).toBeNull());
    expect(row).toHaveTextContent(/^MoviesCouldn’t read this shelf$/);
  });

  describe('on a later visit', () => {
    beforeEach(async () => {
      const { unmount } = show({ path: '' });
      await waitFor(() => expect(localStorage.getItem('media-app.catalog-shelves')).toContain('About Time'));
      unmount();
      resetShelfSummaries();
    });

    it('draws the last answer at once and takes in the new one behind it', async () => {
      const root = later();
      const movies = later();
      serve({ [ROOT]: root.promise, 'api/v1/list/plex/library/sections/6/all?take=3': movies.promise });
      show({ path: '' });
      expect(screen.getByTestId('browse-open-plex:library/sections/6/all')).toHaveTextContent('Movies3,656Abe, About Time');
      expect(screen.queryByTestId('browse-view-loading')).toBeNull();
      root.resolve(ANSWERS[ROOT]);
      movies.resolve({ items: [{ title: 'Zulu' }], total: 9 });
      await waitFor(() => expect(screen.getByTestId('browse-open-plex:library/sections/6/all')).toHaveTextContent('Movies9Zulu'));
    });

    it('keeps the last answer when the refresh fails, and says so', async () => {
      serve({ [ROOT]: new Error('down'), [LIBS]: new Error('down') });
      show({ path: '' });
      expect(await screen.findByTestId('browse-stale')).toHaveTextContent('Couldn’t refresh the catalog');
      expect(screen.getByTestId('browse-open-plex:library/sections/6/all')).toHaveTextContent('Abe, About Time');
    });

    const MOVIES = 'browse-open-plex:library/sections/6/all';
    const KEPT = () => localStorage.getItem('media-app.catalog-shelves');

    it.each([['another person', 'person-2'], ['a page that has not confirmed who it is for', undefined]])('is not drawn for %s', (_who, person) => {
      serve({ [ROOT]: later().promise });
      render(page({ path: '' }, person));
      expect(screen.queryByTestId(MOVIES)).toBeNull();
      expect(screen.getByTestId('browse-view-loading')).toBeInTheDocument();
      if (person) expect(KEPT()).toBeNull();
    });

    it('leaves an open page when the person changes, with an answer still on its way to the last one', async () => {
      const old = later();
      serve({ 'api/v1/list/plex/library/sections/6/all?take=3': old.promise });
      const { rerender } = show({ path: '' });
      await screen.findByTestId(MOVIES);
      serve({ [ROOT]: later().promise });
      rerender(page({ path: '' }, 'person-2'));
      expect(screen.queryByTestId(MOVIES)).toBeNull();
      await act(async () => old.resolve({ items: [{ title: 'Private title' }], total: 1 }));
      expect(KEPT()).toBeNull();
      expect(screen.queryByText(/Private title/)).toBeNull();
    });

    it('is dropped at a sign-out', async () => {
      show({ path: '' });
      await screen.findByTestId(MOVIES);
      act(() => notifySessionChange());
      expect(KEPT()).toBeNull();
    });

    it('is not shown to someone who may no longer read it', async () => {
      serve({ [ROOT]: Object.assign(new Error('no'), { status: 403 }) });
      show({ path: '' });
      expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load the catalog');
      expect(screen.queryByTestId('browse-open-plex:library/sections/6/all')).toBeNull();
      expect(localStorage.getItem('media-app.catalog-shelves')).toBeNull();
    });
  });
});
