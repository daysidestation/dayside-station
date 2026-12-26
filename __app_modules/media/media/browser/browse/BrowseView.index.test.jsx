// @vitest-environment jsdom
// The Browse index pages: the root lists the featured source's libraries by
// kind, says what each shelf holds, names the other sources on one line, and
// folds the sources with nothing to show.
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
  'api/v1/list/?take=50': { items: [{ id: 'files:', title: 'files', itemType: 'container' }, { id: 'app:', title: 'app', itemType: 'container' }, { id: 'plex:', title: 'plex', itemType: 'container' }], total: 3 },
  'api/v1/list/plex?take=50': { items: LIBRARIES, total: 2 },
  'api/v1/list/plex?take=3': { items: LIBRARIES, total: 2 },
  'api/v1/list/app?take=3': { items: [{ title: 'Webcam', itemType: 'item' }, { title: 'Video Call', itemType: 'item' }], total: 15 },
  'api/v1/list/files?take=3': { items: [], total: 0 },
  'api/v1/list/plex/library/sections/6/all?take=3': { items: [{ title: 'Abe', thumbnail: '/abe.jpg' }, { title: 'About Time', thumbnail: '/about-time.jpg' }], total: 3656 },
  'api/v1/list/plex/library/sections/8/all?take=3': { items: [{ title: 'Adolescence' }], total: 247 },
};

const show = (props) => render(
  <MantineProvider><CastTargetProvider><NavProvider>
    <div data-testid="scroll-host"><BrowseView {...props} /></div>
  </NavProvider></CastTargetProvider></MantineProvider>,
);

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
  it('the root is "Library": the featured source first with its libraries by kind, each with a count', async () => {
    show({ path: '' });
    expect(await screen.findByTestId('browse-page-title')).toHaveTextContent('Library');
    const featured = await screen.findByTestId('browse-featured');
    await within(featured).findByTestId('browse-group-films');
    expect(within(featured).getByTestId('browse-open-plex:')).toHaveTextContent('Movies & TV');
    expect(within(featured).getByTestId('browse-row-count-plex:')).toHaveTextContent('2 libraries');
    expect(within(screen.getByTestId('browse-group-films')).getByTestId('browse-open-plex:library/sections/6/all')).toHaveTextContent('Movies');
    expect(within(screen.getByTestId('browse-group-series')).getByTestId('browse-open-plex:library/sections/8/all')).toHaveTextContent('TV Shows');
    await waitFor(() => expect(screen.getByTestId('browse-row-count-plex:library/sections/6/all')).toHaveTextContent('3,656'));
    expect(screen.getByTestId('browse-open-plex:library/sections/6/all')).toHaveTextContent('Abe, About Time');
  });

  it('the general library of a kind leads it: a larger row with pictures of its first titles and its count', async () => {
    show({ path: 'plex', label: 'Movies & TV' });
    const row = await screen.findByTestId('browse-row-plex:library/sections/6/all');
    expect(row).toHaveClass('browse-row--lead');
    await waitFor(() => expect(row.querySelectorAll('.browse-lead-art img')).toHaveLength(2));
    expect(row.querySelector('.browse-lead-art img')).toHaveAttribute('src', '/abe.jpg');
    // The count and the first titles are part of the row's own link.
    const open = screen.getByTestId('browse-open-plex:library/sections/6/all');
    expect(within(open).getByTestId('browse-row-count-plex:library/sections/6/all')).toHaveTextContent('3,656');
    expect(open).toHaveTextContent('Abe, About Time');
  });

  it('the other sources wait behind one line that names them; opened, each says what it holds', async () => {
    show({ path: '' });
    const line = await screen.findByTestId('browse-sources-toggle');
    await waitFor(() => expect(line).toHaveTextContent('Other sources' + 'Apps'));
    expect(line).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('browse-open-app:')).toBeNull();
    fireEvent.click(line);
    expect(line).toHaveAttribute('aria-expanded', 'true');
    expect(line).not.toHaveTextContent('Apps');
    expect(screen.getByTestId('browse-row-count-app:')).toHaveTextContent('15 apps');
    expect(screen.getByTestId('browse-open-app:')).toHaveTextContent('Webcam, Video Call');
  });

  it('the line stays as it was left on this device', async () => {
    const first = show({ path: '' });
    fireEvent.click(await screen.findByTestId('browse-sources-toggle'));
    first.unmount();
    resetShelfSummaries();
    show({ path: '' });
    expect(await screen.findByTestId('browse-open-app:')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('browse-sources-toggle'));
    expect(screen.queryByTestId('browse-open-app:')).toBeNull();
    expect(localStorage.getItem('media-app.browse-other-sources-open')).toBeNull();
  });

  it('Back to one of the other sources finds the line open', async () => {
    show({ path: '', focusedId: 'app:' });
    expect(await screen.findByTestId('browse-open-app:')).toBeInTheDocument();
  });

  it('a source with nothing folds into a line at the end of the others, which opens on request', async () => {
    show({ path: '' });
    fireEvent.click(await screen.findByTestId('browse-sources-toggle'));
    const toggle = await screen.findByTestId('browse-empty-shelves-toggle');
    expect(toggle).toHaveTextContent('1 source with nothing to show');
    expect(screen.queryByTestId('browse-open-files:')).toBeNull();
    fireEvent.click(toggle);
    expect(screen.getByTestId('browse-open-files:')).toHaveTextContent('Local files');
  });

  it('a source whose rows are libraries lists them by kind under its own title', async () => {
    show({ path: 'plex', label: 'Movies & TV' });
    expect(await screen.findByTestId('browse-page-title')).toHaveTextContent('Movies & TV');
    expect(await screen.findByTestId('browse-group-films')).toHaveTextContent('Films');
    expect(screen.getByTestId('browse-group-series')).toHaveTextContent('TV Shows');
    // The row keeps its play and its menu.
    expect(screen.getByTestId('result-more-plex:library/sections/6/all')).toBeInTheDocument();
  });

  it('a source that does not answer is folded too, and still opens; with no other source left the line stands alone', async () => {
    DaysideAPI.mockImplementation(async (url) => {
      if (url === 'api/v1/list/app?take=3') throw new Error('500');
      return ANSWERS[url];
    });
    show({ path: '' });
    const toggle = await screen.findByTestId('browse-empty-shelves-toggle');
    await waitFor(() => expect(toggle).toHaveTextContent('2 sources with nothing to show'));
    fireEvent.click(toggle);
    expect(screen.getByTestId('browse-open-app:')).toBeInTheDocument();
  });
});
