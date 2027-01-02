// @vitest-environment jsdom
// The Catalog: everything the house has, by kind, with how much of each.
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';

const nav = vi.hoisted(() => ({ push: vi.fn(), goToArea: vi.fn() }));
vi.mock('../shell/NavProvider.jsx', () => ({ useNav: () => nav }));
vi.mock('../../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: vi.fn() }));
import { CatalogView } from './CatalogView.jsx';
import { DaysideAPI } from '../../../../../frontend/src/lib/api.mjs';
import { resetShelfSummaries } from '../browse/shelfSummaries.js';
import { PublicAuthContext } from '../../../../../frontend/src/modules/Auth/PublicAuthContext.jsx';
import { notifySessionChange } from '../../../../../frontend/src/lib/auth.js';

const shelf = (key, title, more = {}) => ({ key, title, word: null, kind: null, art: null, covers: [], from: [`plex:item:${key}`], ...more });
const OVERVIEW = { groups: [
  { title: 'Watch', shelves: [shelf('movies', 'Films', { count: 3656, from: ['plex:6'] }), shelf('tv', 'Series', { count: 247 })] },
  { title: 'Read', shelves: [shelf('poetry', 'Poetry', { count: 0, from: ['readalong:poetry'], opens: 'text:poem' }), shelf('books', 'Books')] },
] };
const LISTS = { title: 'Mine', shelves: [shelf('playlists', 'Playlists', { count: 4, from: ['plex:playlists'] })] };
const page = (person = 'person-1', props = {}) => (
  <PublicAuthContext.Provider value={{ data: {}, owner: person && JSON.stringify(['home', person]) }}>
    <MantineProvider><CatalogView {...props} /></MantineProvider>
  </PublicAuthContext.Provider>
);
const show = (person, props) => render(page(person, props));
const later = () => { let answer; const promise = new Promise((resolve, reject) => { answer = { resolve, reject }; }); return { promise, ...answer }; };
const groups = () => screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent);
const KEPT = () => localStorage.getItem('media-app.catalog-shelves');

beforeEach(() => {
  vi.stubGlobal('matchMedia', (query) => Object.assign(new EventTarget(), { matches: false, media: query, addListener() {}, removeListener() {} }));
  resetShelfSummaries();
  localStorage.clear();
  vi.clearAllMocks();
  DaysideAPI.mockReset();
  DaysideAPI.mockResolvedValue(OVERVIEW);
});

describe('the Catalog', () => {
  it('lists the shelves by kind in the order of the server, each with its count', async () => {
    show();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Catalog');
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Everything we have');
    const films = await screen.findByTestId('catalog-shelf-movies');
    expect(films).toHaveTextContent(/^Films 3,656$/);
    expect(groups()).toEqual(['Your lists', 'Watch', 'Read']);
    const watch = screen.getByRole('region', { name: 'Watch' });
    expect(within(watch).getAllByRole('button').map((row) => row.textContent)).toEqual(['Films 3,656', 'Series 247']);
    // One small read says all of it.
    expect(DaysideAPI).toHaveBeenCalledTimes(1);
    expect(DaysideAPI).toHaveBeenCalledWith('api/v1/library');
  });

  it('a shelf opens its page, or what it is when the server says so', async () => {
    show();
    fireEvent.click(await screen.findByTestId('catalog-shelf-movies'));
    expect(nav.push).toHaveBeenLastCalledWith('catalog', { shelf: 'movies', label: 'Films' }, { currentPatch: { focusedId: 'movies' } });
    fireEvent.click(screen.getByTestId('catalog-shelf-poetry'));
    expect(nav.push).toHaveBeenLastCalledWith('catalog', { path: 'text/poem', label: 'Poetry', breadcrumbs: [{ path: '', label: 'Catalog' }] }, { currentPatch: { focusedId: 'poetry' } });
  });

  it('a shelf whose size is not known shows no number; one with nothing in it shows 0', async () => {
    show();
    expect(await screen.findByTestId('catalog-shelf-books')).toHaveTextContent(/^Books$/);
    expect(screen.getByTestId('catalog-shelf-poetry')).toHaveTextContent(/^Poetry 0$/);
  });

  it("Favourites is the first of the household's lists, whatever their group is called", async () => {
    DaysideAPI.mockResolvedValue({ groups: [OVERVIEW.groups[0], LISTS] });
    show();
    const lists = await screen.findByRole('region', { name: 'Mine' });
    expect(groups()).toEqual(['Watch', 'Mine']);
    const rows = within(lists).getAllByRole('button');
    expect(rows.map((row) => row.textContent)).toEqual(['Favourites', 'Playlists 4']);
    fireEvent.click(rows[0]);
    expect(nav.push).toHaveBeenLastCalledWith('favourites', {}, { currentPatch: { focusedId: 'favourites' } });
  });

  it('ends with the sources no shelf names, so nothing goes missing', async () => {
    show();
    await screen.findByTestId('catalog-shelf-movies');
    fireEvent.click(screen.getByTestId('catalog-other-sources'));
    expect(nav.push).toHaveBeenLastCalledWith('catalog', { path: 'sources', label: 'Other sources', breadcrumbs: [{ path: '', label: 'Catalog' }] }, { currentPatch: { focusedId: 'other-sources' } });
  });

  it('Back returns to the row that was pressed', async () => {
    show('person-1', { focusedId: 'tv' });
    await waitFor(() => expect(screen.getByTestId('catalog-shelf-tv')).toHaveFocus());
  });
});

describe('the Catalog while it waits', () => {
  it('holds its rows, with nothing to press and no invented name', async () => {
    const answer = later();
    DaysideAPI.mockReturnValue(answer.promise);
    show();
    const shape = screen.getByTestId('catalog-list').querySelector('[aria-hidden="true"]');
    expect(shape.querySelectorAll('.catalog-row').length).toBeGreaterThanOrEqual(8);
    expect(shape.querySelectorAll('button, a, [tabindex]')).toHaveLength(0);
    expect(shape.textContent.replace(/\u200b/g, '')).toBe('');
    await act(async () => answer.resolve(OVERVIEW));
    expect(screen.getByTestId('catalog-shelf-movies')).toBeInTheDocument();
  });

  it('a failed read says so in one line, and Retry reads it again', async () => {
    DaysideAPI.mockRejectedValue(new Error('down'));
    show();
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load the catalog');
    // The household's own list needs none of the shelves.
    expect(screen.getByTestId('catalog-shelf-favourites')).toBeVisible();
    DaysideAPI.mockResolvedValue(OVERVIEW);
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByTestId('catalog-shelf-movies')).toBeInTheDocument();
    expect(screen.getAllByTestId('catalog-shelf-favourites')).toHaveLength(1);
  });

  describe('on a later visit', () => {
    beforeEach(async () => {
      const { unmount } = show();
      await screen.findByTestId('catalog-shelf-movies');
      expect(KEPT()).toContain('Films');
      unmount();
      resetShelfSummaries();
      DaysideAPI.mockClear();
    });
    const films = () => screen.queryByTestId('catalog-shelf-movies');

    it('draws the last answer at once and takes in the new one behind it', async () => {
      const answer = later();
      DaysideAPI.mockReturnValue(answer.promise);
      show();
      expect(films()).toHaveTextContent('Films 3,656');
      await act(async () => answer.resolve({ groups: [{ title: 'Watch', shelves: [shelf('movies', 'Films', { count: 9 })] }] }));
      expect(films()).toHaveTextContent('Films 9');
      expect(screen.queryByTestId('catalog-shelf-tv')).toBeNull();
    });

    it('keeps the last answer when the refresh fails, and says so', async () => {
      DaysideAPI.mockRejectedValue(new Error('down'));
      show();
      expect(await screen.findByText('Couldn’t refresh the catalog')).toBeInTheDocument();
      expect(films()).toBeInTheDocument();
    });

    it.each([['another person', 'person-2'], ['a page that has not confirmed who it is for', null]])('is not drawn for %s', (_who, person) => {
      DaysideAPI.mockReturnValue(later().promise);
      show(person);
      expect(films()).toBeNull();
      if (person) expect(KEPT()).toBeNull();
    });

    it('leaves an open page when the person changes, with an answer still on its way to the last one', async () => {
      const old = later();
      DaysideAPI.mockReturnValue(old.promise);
      const { rerender } = show();
      DaysideAPI.mockReturnValue(later().promise);
      rerender(page('person-2'));
      expect(films()).toBeNull();
      await act(async () => old.resolve({ groups: [{ title: 'Watch', shelves: [shelf('private', 'Private title')] }] }));
      expect(screen.queryByText('Private title')).toBeNull();
      expect(KEPT()).toBeNull();
    });

    it('is dropped at a sign-out', async () => {
      show();
      await act(async () => notifySessionChange());
      expect(KEPT()).toBeNull();
    });

    it.each([401, 403])('is not shown to someone who may no longer read it (%s)', async (status) => {
      DaysideAPI.mockRejectedValue(Object.assign(new Error('no'), { status }));
      show();
      expect(await screen.findByRole('alert')).toHaveTextContent(status === 401 ? /^Sign in to see the catalogSign in$/ : /^This browser can’t see the catalog$/);
      expect(films()).toBeNull();
      expect(KEPT()).toBeNull();
    });
  });
});
