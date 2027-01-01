// @vitest-environment jsdom
// One shelf of the Catalog: its page by its own key, its panels, and an
// address with a library's section number in it, which ends at the shelf.
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { Canvas } from '../shell/Canvas.jsx';
import { NavProvider } from '../shell/NavProvider.jsx';
import { CastTargetProvider } from '../cast/CastTargetProvider.jsx';
import { DaysideAPI } from '../../../../../frontend/src/lib/api.mjs';
import { reportApiResourceRefusal } from '@/lib/hooks/useApiResource.js';
import { resetShelfSummaries } from './shelfSummaries.js';

vi.mock('../../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: vi.fn(), normalizeImageUrl: (url) => url }));
vi.mock('../search/useContentDispatch.js', () => ({
  useContentDispatch: () => ({ dispatchLeafVerb: vi.fn(), playContainerAsQueue: vi.fn(), addContainerToQueue: vi.fn() }),
}));
vi.mock('./useContentInfo.js', () => ({ useContentInfo: () => ({ info: null, loading: false, error: null, reload: () => {} }) }));
vi.mock('../fleet/useFleetContext.js', () => ({ useFleetContext: () => ({ devices: [] }) }));
vi.mock('@/lib/ui/dismiss/useDismissLayer.js', () => ({ useDismissLayer: () => {} }));
vi.mock('../cast/DispatchTargetPicker.jsx', () => ({ DispatchTargetPicker: () => null }));

const film = (n) => ({ id: `plex:${n}`, title: `Film ${n}`, type: 'movie', itemType: 'leaf' });
const MOVIES = { key: 'movies', title: 'Movies', word: 'Films', kind: 'film', from: ['plex:6'] };
const panels = [{ key: 'collections', title: 'Collections', count: 1 }, { key: 'all', title: 'All', count: 12 }];
const tile = (key, title, from, more) => ({ key, title, word: null, kind: null, art: null, covers: [], from, ...more });
const overview = (...shelves) => ({ groups: [{ title: 'Watch', shelves }] });
let answers;
const refusal = (status) => Object.assign(new Error(String(status)), { status });

beforeEach(() => {
  resetShelfSummaries();
  vi.stubGlobal('matchMedia', (query) => Object.assign(new EventTarget(), { matches: false, media: query, addListener() {}, removeListener() {} }));
  localStorage.clear();
  answers = {
    'api/v1/library': overview(tile('movies', 'Movies', ['plex:6'], { count: 12 }), tile('mixed', 'Mixed', ['plex:7', 'plex:8'])),
    'api/v1/library/shelf/movies?take=50': { items: [{ id: 'plex:900', title: 'Festive', type: 'collection', itemType: 'container' }], total: 1, shelf: MOVIES, panels, panel: 'collections' },
    'api/v1/library/shelf/movies?panel=all&take=50': { items: Array.from({ length: 12 }, (_, n) => film(n + 1)), total: 12, shelf: MOVIES, panels, panel: 'all' },
    'api/v1/list/plex/library/sections/6/recentlyAdded?take=14': { items: [film(7), film(8)], total: 12 },
    'api/v1/list/plex/900/expand?take=50': { items: [film(3)], total: 1 },
  };
  DaysideAPI.mockReset();
  DaysideAPI.mockImplementation(async (url) => {
    if (answers[url] instanceof Error) throw answers[url];
    if (!(url in answers)) throw new Error(`no answer for ${url}`);
    return answers[url];
  });
});

function open(address) {
  window.history.replaceState(null, '', address);
  return render(<MantineProvider><CastTargetProvider><NavProvider><Canvas /></NavProvider></CastTargetProvider></MantineProvider>);
}
const path = () => window.location.pathname;

describe('a shelf', () => {
  const MIXED = { key: 'mixed', title: 'Mixed', word: null, kind: null, from: ['plex:7', 'plex:8'] };
  const mixed = (items, unavailable) => ({ items, total: items.length, shelf: MIXED, unavailable });

  it('holds the shelf actions and tabs through a failed first page and Retry', async () => {
    const url = 'api/v1/library/shelf/movies?take=50';
    const success = answers[url];
    const first = Promise.withResolvers();
    const retry = Promise.withResolvers();
    answers[url] = first.promise;
    const { container } = open('/library/catalog/movies');
    await screen.findByTestId('browse-view-loading');
    const header = container.querySelector('.browse-header--bare[aria-hidden="true"]');
    const tabs = container.querySelector('.browse-panels');
    expect(header.querySelectorAll('.detail-row-shape')).toHaveLength(3);
    expect(header.querySelector('button, a, input, [tabindex]')).toBeNull();
    await act(async () => first.reject(refusal(503)));
    await screen.findByRole('alert');
    expect(header).toBeInTheDocument();
    expect(tabs).toBeInTheDocument();
    answers[url] = retry.promise;
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(header).toBeInTheDocument();
    expect(tabs).toBeInTheDocument();
    await act(async () => retry.resolve(success));
    expect(await screen.findByTestId('browse-dispatch-header')).toBeVisible();
    expect(header).not.toBeInTheDocument();
  });

  it('that could not be read says so and never that it is empty, with Retry', async () => {
    answers['api/v1/library/shelf/mixed?take=50'] = mixed([], ['plex:7', 'plex:8']);
    open('/library/catalog/mixed');
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load this list');
    expect(screen.queryByTestId('browse-empty')).toBeNull();
    expect(screen.getByTestId('browse-page-title')).toHaveTextContent('Mixed');
    answers['api/v1/library/shelf/mixed?take=50'] = mixed([film(1)], []);
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Film 1')).toBeInTheDocument();
  });

  it('with a source missing shows the rest and says that something is missing, with Retry', async () => {
    answers['api/v1/library/shelf/mixed?take=50'] = mixed([film(1)], ['plex:8']);
    open('/library/catalog/mixed');
    expect(await screen.findByText('Film 1')).toBeInTheDocument();
    const notice = screen.getByTestId('browse-incomplete');
    expect(notice).toHaveTextContent('Part of this shelf couldn’t be read');
    answers['api/v1/library/shelf/mixed?take=50'] = mixed([film(1), film(2)], []);
    fireEvent.click(within(notice).getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Film 2')).toBeInTheDocument();
    expect(screen.queryByTestId('browse-incomplete')).toBeNull();
  });

  it('opens by its key: its name, the way back to the Catalog, and what the server puts first', async () => {
    open('/library/catalog/movies');
    expect(await screen.findByTestId('browse-page-title')).toHaveTextContent('Movies');
    expect(await screen.findByTestId('browse-open-plex:900')).toHaveTextContent('Festive');
    expect(screen.getByRole('navigation', { name: 'Breadcrumb' })).toHaveTextContent(/^Catalog$/);
    expect(screen.getByRole('tab', { name: /^Collections/ })).toHaveAttribute('aria-selected', 'true');
    expect(path()).toBe('/library/catalog/movies');
  });

  it('retires the shelf title, panel counts and open action menu through Retry', async () => {
    const url = 'api/v1/library/shelf/movies?take=50';
    const original = answers[url];
    answers[url] = { ...original, shelf: { ...MOVIES, title: 'Private shelf' } };
    open('/library/catalog/movies');
    fireEvent.click(await screen.findByTestId('browse-dispatch-more'));
    expect(await screen.findByTestId('browse-dispatch-queue')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Choose where to play Private shelf' })).toBeVisible();
    act(() => reportApiResourceRefusal('api/v1/library/shelf/movies?panel=collections&take=50', refusal(403)));
    const withdrawn = () => {
      expect(screen.queryByTestId('browse-dispatch-queue')).toBeNull();
      expect(screen.queryByTestId('browse-dispatch-play')).toBeNull();
      expect(screen.queryByTestId('browse-panels')).toBeNull();
      expect(screen.getByTestId('browse-page-title')).not.toHaveTextContent('Private shelf');
      expect(screen.getByRole('navigation', { name: 'Breadcrumb' })).toHaveTextContent('Catalog');
    };
    withdrawn();
    const retry = Promise.withResolvers();
    answers[url] = retry.promise;
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    withdrawn();
    await act(async () => retry.resolve(original));
    expect(await screen.findByTestId('browse-dispatch-play')).toBeVisible();
    expect(screen.getByTestId('browse-page-title')).toHaveTextContent('Movies');
    expect(screen.queryByTestId('browse-dispatch-queue')).toBeNull();
  });

  it('keeps independent navigation until the panel supplying it is itself denied', async () => {
    answers['api/v1/library/shelf/movies?panel=all&take=50'] = refusal(403);
    open('/library/catalog/movies');
    fireEvent.click(await screen.findByRole('tab', { name: /^All/ }));
    await screen.findByRole('alert');
    expect(screen.getByRole('tab', { name: /^Collections/ })).toBeVisible();
    act(() => reportApiResourceRefusal('api/v1/library/shelf/movies?take=50', refusal(403)));
    expect(screen.queryByRole('tab', { name: /^Collections/ })).toBeNull();
    expect(screen.queryByTestId('browse-dispatch-play')).toBeNull();
  });

  it('a panel opens in place: one step Back leaves the shelf, and its address does not change', async () => {
    open('/library/catalog/movies');
    const before = window.history.length;
    fireEvent.click(await screen.findByRole('tab', { name: /^All/ }));
    // Its name and its panels stay while the rows are read.
    expect(screen.getByRole('tab', { name: /^All/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('browse-page-title')).toHaveTextContent('Movies');
    expect(await screen.findByTestId('browse-row-plex:1')).toBeInTheDocument();
    expect(await screen.findByTestId('browse-recent')).toHaveTextContent('Recently added');
    expect(window.history.length).toBe(before);
    expect(path()).toBe('/library/catalog/movies');
  });

  it('what is opened from it sits under it: "Catalog / Movies"', async () => {
    open('/library/catalog/movies');
    fireEvent.click(await screen.findByTestId('browse-open-plex:900'));
    expect(path()).toBe('/library/catalog/plex/900');
    expect(await screen.findByTestId('browse-crumb-parent-1')).toHaveTextContent('Movies');
    expect(screen.getByTestId('browse-crumb-parent-0')).toHaveTextContent('Catalog');
    fireEvent.click(screen.getByTestId('browse-crumb-parent-1'));
    expect(path()).toBe('/library/catalog/movies');
    expect(await screen.findByTestId('browse-open-plex:900')).toBeInTheDocument();
  });

  it('a shelf with one panel shows no row of them', async () => {
    answers['api/v1/library/shelf/movies?take=50'] = { ...answers['api/v1/library/shelf/movies?panel=all&take=50'], panels: [panels[1]] };
    open('/library/catalog/movies');
    await screen.findByTestId('browse-row-plex:1');
    expect(screen.queryByRole('tab')).toBeNull();
  });

  it.each([500, 502, 503, 504, 401, 403, undefined])('an address answered with %s is never said to be missing', async (status) => {
    answers['api/v1/library/shelf/plex:12?take=50'] = refusal(status);
    open('/library/catalog/plex:12');
    expect(await screen.findByRole('button', { name: /Retry/ })).toBeInTheDocument();
    expect(screen.queryByTestId('not-found')).toBeNull();
  });

  it('a shelf no one has says so; one that could not be read can be tried again', async () => {
    answers['api/v1/library/shelf/nowhere?take=50'] = refusal(404);
    const { unmount } = open('/library/catalog/nowhere');
    expect(await screen.findByTestId('not-found')).toBeInTheDocument();
    unmount();
    answers['api/v1/library/shelf/movies?take=50'] = refusal(500);
    open('/library/catalog/movies');
    expect(await screen.findByRole('button', { name: /Retry/ })).toBeInTheDocument();
  });
});

describe('the address of a whole source', () => {
  const GAMES = { key: 'games', title: 'All Games', word: null, kind: null, from: ['arcade:one', 'arcade:two'] };
  const folder = { items: [{ id: 'arcade:one', title: 'Console One', itemType: 'container' }], total: 1 };
  const game = { id: 'arcade:one/kart', title: 'Kart', type: 'game', itemType: 'leaf' };

  it('ends at the shelf that holds all of it, so games show and not their consoles', async () => {
    answers['api/v1/library'] = overview(tile('games', 'All Games', GAMES.from), tile('one', 'Console One', ['arcade:one']));
    answers['api/v1/library/shelf/games?take=50'] = { items: [game], total: 1, shelf: GAMES };
    answers['api/v1/list/arcade?take=50'] = folder;
    open('/library/catalog/source/arcade');
    expect(await screen.findByText('Kart')).toBeInTheDocument();
    expect(path()).toBe('/library/catalog/games');
    expect(screen.queryByText('Console One')).toBeNull();
  });

  it('opens the source when no one shelf holds all of it', async () => {
    answers['api/v1/library'] = overview(tile('games', 'Games', GAMES.from), tile('three', 'Console Three', ['arcade:three']));
    answers['api/v1/list/arcade?take=50'] = folder;
    open('/library/catalog/source/arcade');
    expect(await screen.findByText('Console One')).toBeInTheDocument();
    expect(path()).toBe('/library/catalog/source/arcade');
  });
});

describe("an address with a library's section number", () => {
  it.each(['/library/catalog/plex/library/sections/6/all', '/library?view=browse&path=plex/library/sections/6/all'])('%s ends at the shelf made of that library alone', async (address) => {
    open(address);
    await waitFor(() => expect(path()).toBe('/library/catalog/movies'));
    expect(await screen.findByTestId('browse-page-title')).toHaveTextContent('Movies');
  });

  it('opens the folder when no shelf, or more than one, is made of it alone', async () => {
    answers['api/v1/list/plex/library/sections/7/all/expand?take=50'] = { items: [film(71)], total: 1 };
    answers['api/v1/list/plex/library/sections/7/recentlyAdded?take=14'] = { items: [], total: 0 };
    const { unmount } = open('/library/catalog/plex/library/sections/7/all');
    expect(await screen.findByTestId('browse-row-plex:71')).toBeInTheDocument();
    unmount();
    resetShelfSummaries();
    answers['api/v1/library'] = overview(tile('movies', 'Movies', ['plex:6']), tile('films', 'Films', ['plex:6']));
    answers['api/v1/list/plex/library/sections/6/all/expand?take=50'] = { items: [film(61)], total: 1 };
    open('/library/catalog/plex/library/sections/6/all');
    expect(await screen.findByTestId('browse-row-plex:61')).toBeInTheDocument();
    expect(path()).toBe('/library/catalog/plex/library/sections/6/all');
  });

  it('opens the folder when the shelves cannot be read, and stays there when they come after all', async () => {
    answers['api/v1/library'] = refusal(500);
    answers['api/v1/list/plex/library/sections/6/all/expand?take=50'] = { items: [film(61)], total: 1 };
    open('/library/catalog/plex/library/sections/6/all');
    expect(await screen.findByTestId('browse-row-plex:61')).toBeInTheDocument();
    answers['api/v1/library'] = overview(tile('movies', 'Movies', ['plex:6']));
    await act(async () => {});
    expect(path()).toBe('/library/catalog/plex/library/sections/6/all');
  });
});
