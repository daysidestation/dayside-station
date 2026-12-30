// @vitest-environment jsdom
// The Browse index pages: a source of libraries lists them by kind and names the
// other sources on one line that leads to their own page; that page ends with the
// sources that list nothing. The Catalog itself: catalog/CatalogView.test.jsx.
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { BrowseView } from "./BrowseView.jsx";
import { NavProvider } from "../shell/NavProvider.jsx";
import { CastTargetProvider } from "../cast/CastTargetProvider.jsx";
import { DaysideAPI } from "../../../../../frontend/src/lib/api.mjs";
import { resetShelfSummaries } from "./shelfSummaries.js";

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

const page = (props) => (
  <MantineProvider><CastTargetProvider><NavProvider>
    <div data-testid="scroll-host"><BrowseView {...props} /></div>
  </NavProvider></CastTargetProvider></MantineProvider>
);
const show = (props) => render(page(props));

beforeEach(() => {
  resetShelfSummaries();
  vi.stubGlobal('matchMedia', (query) => Object.assign(new EventTarget(), { matches: false, media: query, addListener() {}, removeListener() {} }));
  localStorage.clear();
  window.history.replaceState(null, '', '/library/catalog');
  DaysideAPI.mockReset();
  DaysideAPI.mockImplementation(async (url) => {
    if (!(url in ANSWERS)) throw new Error(`no answer for ${url}`);
    return ANSWERS[url];
  });
});

describe('Browse index pages', () => {
  it('no trail starts at another menu page', () => {
    show({ path: 'singalong/hymn', label: 'Hymns', breadcrumbs: [{ path: '', label: 'Catalog' }] });
    expect(screen.getByRole('navigation', { name: 'Breadcrumb' })).toHaveTextContent(/^Catalog\/Hymns$/);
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

  it('the magazines page goes by its name and offers nothing to play', async () => {
    const answers = { ...ANSWERS, 'api/v1/list/komga?take=50': { items: [{ id: 'komga:lib:c', title: 'Comics', itemType: 'container' }], total: 1 } };
    DaysideAPI.mockImplementation(async (url) => answers[url] ?? { items: [], total: 0 });
    show({ path: 'komga', containerItem: { id: 'komga:', title: 'komga', itemType: 'container' } });
    expect(await screen.findByTestId('browse-page-title')).toHaveTextContent('Magazines & comics');
    await screen.findByText('Comics');
    expect(screen.queryByText(/^Play/)).toBeNull();
    expect(screen.queryByText('Shuffle')).toBeNull();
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
    expect(window.location.pathname).toBe('/library/catalog/singalong/hymn');
  });

  it('a source with nothing ends the page as a name, still a link', async () => {
    show({ path: 'sources' });
    const empty = await screen.findByTestId('browse-empty-shelves');
    expect(empty).toHaveTextContent('Connected, nothing listed');
    expect(within(empty).getByTestId('browse-open-files:')).toHaveTextContent('Local files');
    expect(within(empty).queryByTestId('browse-open-app:')).toBeNull();
  });

  it.each([[401, 'Sign in to see this shelf'], [403, 'This browser can’t see this shelf']])('a source that was refused (%s) says why on its row', async (status, said) => {
    DaysideAPI.mockImplementation(async (url) => {
      if (url === 'api/v1/list/app?take=3') throw Object.assign(new Error('no'), { status });
      return ANSWERS[url];
    });
    show({ path: 'sources' });
    const app = await screen.findByTestId('browse-row-app:');
    await waitFor(() => expect(app).toHaveTextContent(said));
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
      expect(window.location.pathname).toBe('/library/catalog/source/app');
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
    expect(window.location.pathname).toBe('/library/catalog/source/sources');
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
});
