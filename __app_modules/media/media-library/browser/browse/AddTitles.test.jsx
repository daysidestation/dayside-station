// Add titles from: found by name or chosen by rule, counted before they are added.
import React from 'react';
import { MantineProvider } from '@mantine/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const api = vi.hoisted(() => vi.fn());
const search = vi.hoisted(() => ({ results: [], searchSettled: true, streamError: null, handleInput: vi.fn(), retrySource: vi.fn() }));
vi.mock('../../../../../frontend/src/lib/api.mjs', async (original) => ({ ...(await original()), DaysideAPI: api }));
vi.mock('../shell/NavProvider.jsx', () => ({ useNav: () => ({ push: vi.fn(), replace: vi.fn(), pop: vi.fn(), depth: 2, backDestination: 'On display' }) }));
vi.mock('../household/useItemVerbs.jsx', () => ({ useItemVerbs: () => ({ run: vi.fn() }), isCollection: () => false }));
vi.mock('../../../../../__capabilities/content-catalog/browser/picker-controller.mjs', () => ({
  useContentCombobox: () => {
    const [words, setWords] = React.useState('');
    return { ...search, state: { search: words, results: search.results }, handleInput: (text) => { search.handleInput(text); setWords(text); } };
  },
}));

import { resetApiResourceCache } from '../../../../../frontend/src/lib/hooks/useApiResource.js';
import { DisplaysContext } from './DisplaysProvider.jsx';
import { displaysVisit } from './displaysMemory.js';
import { arrangeServer, refused, title } from './arrangeServer.fixture.mjs';
import { ArrangeNotices } from './ArrangeNotices.jsx';
import { ArrangeView } from './ArrangeView.jsx';

const holder = (id, name, type) => ({ id: `plex:${id}`, title: name, itemType: 'container', childCount: 3, metadata: { type }, art: { url: null, shape: 'tall' } });
const film = (id) => ({ ...title(id), itemType: 'leaf', metadata: { type: 'movie' } });
let server;
let visits = 0;
const settings = () => screen.getByTestId('arrange-settings');
const sheet = () => screen.getByRole('dialog', { name: 'Add titles to Display A' });
const notice = () => screen.getByRole('region', { name: 'Changes to what is on display' });
const press = (name, where = screen) => fireEvent.click(where.getByRole('button', { name }));
const type = (value) => fireEvent.change(within(sheet()).getByRole('searchbox'), { target: { value } });
const find = (...results) => { Object.assign(search, { results }); type(''); type('sa'); };
const filled = () => [...settings().querySelectorAll('.arrange-lines > li')].map((line) => line.textContent);
const show = () => {
  const visit = displaysVisit(`ada${visits += 1}`, `a${visits}`);
  render(<MantineProvider><DisplaysContext.Provider value={{ shown: true, mayArrange: true, visit }}><ArrangeView tab="one" display="a" /><ArrangeNotices visit={visit} /></DisplaysContext.Provider></MantineProvider>);
};
async function open() {
  show();
  fireEvent.click(await screen.findByRole('button', { name: 'Add titles from' }));
}

beforeEach(() => {
  localStorage.clear();
  resetApiResourceCache();
  vi.clearAllMocks();
  Object.assign(search, { results: [], searchSettled: true, streamError: null });
  server = arrangeServer();
  api.mockImplementation(server.answer);
});

describe('by name', () => {
  it('a collection is counted, then added whole', async () => {
    await open();
    find(film('x9'), holder('rain', 'Rain', 'collection'));
    expect(search.handleInput).toHaveBeenLastCalledWith('sa');
    // What brings many stands before a single title.
    expect(within(sheet()).getAllByRole('listitem').map((row) => row.textContent)).toEqual([expect.stringMatching(/^Rain/), expect.stringMatching(/^Title x9/)]);
    press(/^Rain/, within(sheet()));
    expect(await within(sheet()).findByText('3 titles')).toBeInTheDocument();
    press('Add everything in it', within(sheet()));
    expect(screen.queryByRole('dialog')).toBeNull();
    await within(notice()).findByText('Added Rain to Display A');
    expect(server.log.at(-1)).toEqual(['PUT', 'displays/a', { revision: 'r1', lines: [{ type: 'list', id: 'plex:70' }, { type: 'list', id: 'plex:rain' }], take: 60 }]);
    await waitFor(() => expect(filled()).toEqual(['List aCollection · 9 titles', 'RainCollection · 3 titles']));
  });

  it('a series also by its newest, or itself as one title', async () => {
    await open();
    find(holder('saga', 'Saga', 'show'));
    press(/^Saga/, within(sheet()));
    await within(sheet()).findByText('2 titles');
    expect(within(sheet()).getAllByRole('listitem').map((row) => row.textContent)).toEqual(['Everything in it2 titlesAdd', 'Only the newest1 title · Title s2Add', 'The whole as one title1 title · Title sagaAdd']);
    press('Add only the newest', within(sheet()));
    await within(notice()).findByText('Added Newest of Saga to Display A');
    expect(server.log.at(-1)[2].lines.at(-1)).toEqual({ type: 'newest', ids: ['plex:saga'] });
  });

  it('says at once when there is nothing in it, and when it could not be read', async () => {
    await open();
    find(holder('none', 'None yet', 'collection'));
    press(/^None yet/, within(sheet()));
    expect(await within(sheet()).findByText('There is nothing in it now')).toBeInTheDocument();
    expect(within(sheet()).queryByRole('button', { name: /^Add/ })).toBeNull();
    press('Search', within(sheet()));
    expect(within(sheet()).getByRole('searchbox')).toHaveValue('sa');
    api.mockImplementation(async (path, ...rest) => (path.includes('display-lines') ? { lines: [{ line: { type: 'list', id: 'plex:rain' }, lists: [], count: null, titles: [] }] } : server.answer(path, ...rest)));
    find(holder('rain', 'Rain', 'collection'));
    press(/^Rain/, within(sheet()));
    expect(await within(sheet()).findByText('It could not be read just now')).toBeInTheDocument();
    api.mockImplementation(server.answer);
    press('Try again', within(sheet()));
    expect(await within(sheet()).findByText('3 titles')).toBeInTheDocument();
  });

  it('titles one by one stand together, and one left out comes back', async () => {
    await open();
    find(film('x1'));
    press(/^Title x1/, within(sheet()));
    await within(notice()).findByText('Added Title x1 to Display A');
    press('Add titles from');
    find(film('aout'), film('a1'));
    expect(within(sheet()).getByRole('button', { name: /^Title a1/ })).toBeDisabled();
    await waitFor(() => expect(within(sheet()).getByRole('button', { name: /^Title aout/ })).toBeEnabled());
    press(/^Title aout/, within(sheet()));
    await within(notice()).findByText('Added Title aout to Display A');
    expect(server.log.at(-1)[2]).toMatchObject({ leaveOut: [], lines: [{ type: 'list', id: 'plex:70' }, { type: 'titles', ids: ['plex:x1', 'plex:aout'] }] });
    await waitFor(() => expect(filled().at(-1)).toBe('Chosen titles2 titles'));
    press('Undo: Added Title aout to Display A');
    await waitFor(() => expect(filled().at(-1)).toBe('Chosen titles1 title'));
  });

  describe('on a display of more titles than are listed', () => {
    beforeEach(() => server.elsewhere((was) => ({ ...was, displays: was.displays.map((each) => (each.id === 'a' ? { ...each, titles: Array.from({ length: 100 }, (_, n) => title(n === 89 ? 'saga' : `a${n + 1}`)) } : each)) }), null));

    it('one further on is already there: the server says so', async () => {
      await open();
      find(film('a80'), film('x1'), holder('saga', 'Saga', 'show'));
      await waitFor(() => expect(within(sheet()).getByRole('button', { name: /^Title x1/ })).toBeEnabled());
      expect(within(sheet()).getByRole('button', { name: /^Title a80.*Already on this display/ })).toBeDisabled();
      expect(api.mock.calls.map(([path]) => decodeURIComponent(path)).filter((path) => path.includes('has='))).toEqual([expect.stringContaining('has=["plex:a80","plex:x1"]')]);
      press(/^Saga/, within(sheet()));
      await waitFor(() => expect(within(sheet()).getAllByRole('listitem').at(-1)).toHaveTextContent('The whole as one titleAlready on this display'));
    });

    it('a total never counts one twice, also when that could not be asked', async () => {
      api.mockImplementation((path, data, method) => (path.includes('has=') ? Promise.reject(refused(500, {})) : method === 'PUT' ? new Promise(() => {}) : server.answer(path, data, method)));
      await open();
      expect(within(settings()).getByText('Show all 100')).toBeInTheDocument();
      find(film('a80'));
      await waitFor(() => expect(within(sheet()).getByRole('button', { name: /^Title a80/ })).toBeEnabled());
      press(/^Title a80/, within(sheet()));
      expect(within(settings()).getByText('Show all 100')).toBeInTheDocument();
    });
  });

  it('waits, finds nothing, or fails, each in its words', async () => {
    await open();
    Object.assign(search, { searchSettled: false });
    find();
    expect(within(sheet()).queryByText('Nothing in the library is called that.')).toBeNull();
    Object.assign(search, { searchSettled: true });
    fireEvent.change(within(sheet()).getByRole('searchbox'), { target: { value: 'sag' } });
    expect(within(sheet()).getByText('Nothing in the library is called that.')).toBeInTheDocument();
    Object.assign(search, { searchSettled: false, streamError: new Error('down') });
    fireEvent.change(within(sheet()).getByRole('searchbox'), { target: { value: 'saga' } });
    press('Retry', within(sheet()));
    expect(search.retrySource).toHaveBeenCalled();
  });
});

describe('films by rule', () => {
  it('are counted as the rule changes, then added', async () => {
    await open();
    press(/^Films by rule/, within(sheet()));
    const add = () => within(sheet()).getByRole('button', { name: 'Add' });
    await waitFor(() => expect(within(sheet()).getByRole('status')).toHaveTextContent('24 titles'));
    fireEvent.click(within(sheet()).getByRole('checkbox', { name: 'R' }));
    await within(sheet()).findByText('No film is like that now');
    expect(add()).toBeDisabled();
    fireEvent.click(within(sheet()).getByRole('checkbox', { name: 'R' }));
    fireEvent.click(within(sheet()).getByRole('checkbox', { name: 'PG' }));
    fireEvent.click(within(sheet()).getByRole('checkbox', { name: 'G' }));
    fireEvent.change(within(sheet()).getByLabelText('Films'), { target: { value: 'newest 12' } });
    await within(sheet()).findByText('12 titles');
    fireEvent.click(add());
    await within(notice()).findByText('Added Films by rule: newest 12, G and PG to Display A');
    expect(server.log.at(-1)[2].lines.at(-1)).toEqual({ type: 'films', library: 1, ratings: ['G', 'PG'], newest: 12 });
    expect(filled().at(-1)).toBe('Films by rule: newest 12, G and PG12 titles');
  });

  it('says so when the libraries cannot be read', async () => {
    api.mockImplementation(async (path, ...rest) => { if (path.includes('film-libraries')) throw refused(503, { code: 'CANNOT_CHECK' }); return server.answer(path, ...rest); });
    await open();
    press(/^Films by rule/, within(sheet()));
    expect(await within(sheet()).findByRole('button', { name: 'Retry' })).toBeInTheDocument();
    expect(within(sheet()).queryByText('There is no library of films.')).toBeNull();
  });
});

it('a display with nothing in it says so, in the list and by itself', async () => {
  server.elsewhere((was) => ({ ...was, displays: was.displays.map((each) => (each.id === 'a' ? { ...each, lines: [], pins: [], leaveOut: [], titles: [] } : each)) }), null);
  show();
  expect(await screen.findByRole('button', { name: /^Display A Nothing in it yet, so not shown/ })).toBeInTheDocument();
  expect(await within(settings()).findByText('There is nothing in it yet, so it is not shown.')).toBeInTheDocument();
});

it('what this viewer may not read is said as that: a search, what a line brings, and the film libraries', async () => {
  const no = (status) => Object.assign(new Error('no'), { status });
  await open();
  Object.assign(search, { searchSettled: false, streamError: no(401) });
  type('');
  type('sa');
  expect(within(sheet()).getByText('Sign in to see what was found')).toBeInTheDocument();
  Object.assign(search, { searchSettled: true, streamError: null });
  api.mockRejectedValue(no(403));
  find(holder('saga', 'Saga', 'show'));
  press(/^Saga/, within(sheet()));
  expect(await within(sheet()).findByText(/can’t see Saga/)).toBeInTheDocument();
  press('Search', within(sheet()));
  type('');
  press(/^Films by rule/, within(sheet()));
  expect(await within(sheet()).findByText(/can’t see the film libraries/)).toBeInTheDocument();
});
