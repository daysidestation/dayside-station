// On display: the tabs, what is remembered, and what waits, fails or is empty.
import React from 'react';
import { MantineProvider } from '@mantine/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const api = vi.hoisted(() => vi.fn());
const run = vi.hoisted(() => vi.fn());
const nav = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), pop: vi.fn(), goToArea: vi.fn(), nameEntry: vi.fn(), backDestination: 'Films' }));
vi.mock('../../../../../frontend/src/lib/api.mjs', async (original) => ({ ...(await original()), DaysideAPI: api }));
vi.mock('../shell/NavProvider.jsx', () => ({ useNav: () => nav }));
vi.mock('../household/useItemVerbs.jsx', () => ({ useItemVerbs: () => ({ run }), isCollection: ({ type }) => type === 'album' }));

import { resetApiResourceCache } from '../../../../../frontend/src/lib/hooks/useApiResource.js';
import { DisplaysContext } from './DisplaysProvider.jsx';
import { ASK_AGAIN_MS, displaysPath, displaysVisit } from './displaysMemory.js';
import { DisplaysView } from './DisplaysView.jsx';
import { DisplayView } from './DisplayView.jsx';

const NAMES = { one: 'One', two: 'Two', three: 'Three' };
const title = (id, more = {}) => ({ id: `plex:${id}`, title: `Title ${id}`, type: 'movie', parentTitle: null, art: { url: null, shape: 'tall' }, ...more });
const page = (tab, more = {}) => ({
  date: '2026-01-05', pending: false, tab, tabs: Object.entries(NAMES).map(([id, name]) => ({ id, name })),
  displays: [{ id: `${tab}-shelf`, name: `Shelf of ${tab}`, note: null, total: 2, titles: [title(`${tab}1`), title(`${tab}2`, { type: 'album' })] }], ...more,
});
const answers = (by) => api.mockImplementation(async (path) => { const answer = by[path] ?? by.any; if (answer instanceof Error) throw answer; return answer; });
const all = { [displaysPath()]: page('one'), [displaysPath('one')]: page('one'), [displaysPath('two')]: page('two'), [displaysPath('three')]: page('three') };
const inHome = (view) => <MantineProvider><DisplaysContext.Provider value={{ shown: true, person: 'ada', visit: displaysVisit('ada') }}>{view}</DisplaysContext.Provider></MantineProvider>;
const selected = () => screen.getByRole('tab', { selected: true });

beforeEach(() => { localStorage.clear(); resetApiResourceCache(); vi.clearAllMocks(); answers(all); });
afterEach(() => vi.useRealTimers());

describe('the tabs', () => {
  it('opens at the first, named to a screen reader as tabs over their panel', async () => {
    render(inHome(<DisplaysView />));
    await screen.findByText('Shelf of one');
    expect(within(screen.getByRole('tablist', { name: 'On display' })).getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['One', 'Two', 'Three']);
    expect(selected()).toHaveTextContent('One');
    expect(screen.getByRole('tabpanel', { name: 'One' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'On display' })).toBeInTheDocument();
    expect(nav.nameEntry).toHaveBeenCalledWith('One');
  });

  it('a switch replaces the address, by pointer or arrow key, and the row stays while the tab loads', async () => {
    let come;
    const { rerender } = render(inHome(<DisplaysView tab="one" />));
    await screen.findByText('Shelf of one');
    api.mockImplementation((path) => (path === displaysPath('two') ? new Promise((resolve) => { come = () => resolve(page('two')); }) : Promise.resolve(all[path])));
    resetApiResourceCache(displaysPath('two'));
    const row = screen.getByRole('tablist');
    fireEvent.click(screen.getByRole('tab', { name: 'Two' }));
    expect(nav.replace).toHaveBeenCalledWith('displays', { tab: 'two' });
    expect(nav.push).not.toHaveBeenCalled();
    rerender(inHome(<DisplaysView tab="two" />));
    expect(screen.getByRole('tablist')).toBe(row);
    expect(selected()).toHaveTextContent('Two');
    expect(screen.queryByText('Shelf of one')).toBeNull();
    await waitFor(() => expect(come).toBeTypeOf('function'));
    await act(async () => come());
    await screen.findByText('Shelf of two');
    selected().focus();
    fireEvent.keyDown(selected(), { key: 'ArrowRight' });
    expect(nav.replace).toHaveBeenLastCalledWith('displays', { tab: 'three' });
  });

  it('opens at the tab last open today, and at the first when that one is gone', async () => {
    displaysVisit('ada').keepTab('three');
    const first = render(inHome(<DisplaysView />));
    await screen.findByText('Shelf of three');
    first.unmount();
    displaysVisit('ada').keepTab('gone');
    answers({ ...all, any: page('one') });
    render(inHome(<DisplaysView />));
    await screen.findByText('Shelf of one');
    expect(selected()).toHaveTextContent('One');
  });

  it('with one tab there is no row', async () => {
    answers({ any: page('one', { tabs: [{ id: 'one', name: 'One' }] }) });
    render(inHome(<DisplaysView />));
    await screen.findByText('Shelf of one');
    expect(screen.queryByRole('tab')).toBeNull();
    expect(screen.queryByRole('tabpanel')).toBeNull();
  });

  it('the other tabs are read behind the open one', async () => {
    render(inHome(<DisplaysView />));
    await waitFor(() => expect(api.mock.calls.map(([path]) => path)).toEqual(expect.arrayContaining([displaysPath('two'), displaysPath('three')])));
  });
});

describe('what is opened', () => {
  it('a heading opens the shelf; a cover opens the title’s page and never plays', async () => {
    render(inHome(<DisplaysView />));
    fireEvent.click(await screen.findByRole('button', { name: 'Shelf of one 2 titles' }));
    expect(nav.push).toHaveBeenCalledWith('display', { display: 'one-shelf', label: 'Shelf of one' });
    fireEvent.click(screen.getByRole('button', { name: 'Title one1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Title one2' }));
    expect(run.mock.calls.map(([kind, item]) => [kind, item.id])).toEqual([['details', 'plex:one1'], ['open', 'plex:one2']]);
  });
});

describe('waiting, failure, nothing', () => {
  it('waits in the shape this tab had last time', async () => {
    displaysVisit('ada').keepShapes('one', ['tss', 'l'], ['one', 'two']);
    api.mockImplementation(() => new Promise(() => {}));
    const { container } = render(inHome(<DisplaysView />));
    expect(container.querySelectorAll('.display-shelves [data-frame="landscape"]')).toHaveLength(1);
    expect(container.querySelector('[data-frame]')).toHaveAttribute('data-frame', 'tall');
    expect(container.querySelectorAll('.display-tab')).toHaveLength(2);
  });

  it('a failure keeps its space, and Retry reads again', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    answers({ any: Object.assign(new Error('no'), { status: 400 }) });
    const { container } = render(inHome(<DisplaysView />));
    const alert = await screen.findByRole('alert', {}, { timeout: 8000 });
    expect(container.querySelector('.ds-slot__held [data-frame]')).not.toBeNull();
    answers(all);
    fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }));
    await screen.findByText('Shelf of one');
  });

  it('pending is loading; it asks again and in the end says it could not', async () => {
    vi.useFakeTimers();
    answers({ any: { date: '2026-01-05', pending: true, tab: null, tabs: [], displays: [] } });
    const { container } = render(inHome(<DisplaysView />));
    await act(() => vi.advanceTimersByTimeAsync(10));
    expect(container.querySelector('.ds-slot--loading')).not.toBeNull();
    for (const pause of ASK_AGAIN_MS) await act(() => vi.advanceTimersByTimeAsync(pause + 10));
    expect(screen.getByRole('alert')).toHaveTextContent('Retry');
  });

  it('with nothing on display it says so', async () => {
    answers({ any: page(null, { tabs: [], displays: [] }) });
    render(inHome(<DisplaysView />));
    expect(await screen.findByTestId('displays-empty')).toBeInTheDocument();
  });
});

describe('an opened shelf', () => {
  let ask;
  const many = Array.from({ length: 130 }, (_, i) => title(`t${i}`));
  const serve = (order = () => 'a', total = many) => api.mockImplementation(async (path) => {
    const query = new URL(path, 'http://x').searchParams;
    const skip = Number(query.get('skip'));
    if (query.get('order') && query.get('order') !== order()) throw Object.assign(new Error('changed'), { status: 409 });
    return { date: '2026-01-05', id: 's', pending: false, name: 'Shelf', note: 'Newest', filledWith: ['Films of this year'], order: order(), total: total.length, skip, take: 60, titles: total.slice(skip, skip + 60) };
  });
  const near = () => act(async () => { ask?.(); });
  const names = () => screen.getAllByRole('button', { name: /^Title t/ }).map((button) => button.getAttribute('aria-label'));
  beforeEach(() => {
    ask = null;
    vi.stubGlobal('IntersectionObserver', class {
      constructor(tell) { this.tell = tell; }
      observe(node) { if (node.classList.contains('display-more')) ask = () => this.tell([{ isIntersecting: true }]); }
      disconnect() {}
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('says what fills it and loads page after page, each title once', async () => {
    serve();
    render(inHome(<DisplayView display="s" label="Shelf" />));
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Shelf');
    await screen.findByText('Films of this year. Newest. 130 titles.');
    await near();
    await waitFor(() => expect(names().length).toBeGreaterThan(60));
    await near();
    await waitFor(() => expect(names()).toEqual(many.map((one) => one.title)));
    expect(screen.queryByTestId('display-more')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Films' }));
    expect(nav.pop).toHaveBeenCalled();
  });

  it('comes back with every page it had', async () => {
    serve();
    const first = render(inHome(<DisplayView display="s" />));
    await screen.findByText(/130 titles/);
    await near();
    await waitFor(() => expect(names().length).toBeGreaterThan(60));
    const had = names().length;
    first.unmount();
    render(inHome(<DisplayView display="s" />));
    expect(names()).toHaveLength(had);
  });

  it('starts again when the order it came in is gone', async () => {
    let order = 'a';
    serve(() => order);
    render(inHome(<DisplayView display="s" />));
    await screen.findByText(/130 titles/);
    order = 'b';
    await near();
    await waitFor(() => expect(api.mock.calls.filter(([path]) => path.includes('skip=0'))).toHaveLength(2));
    await near();
    await waitFor(() => expect(names().length).toBeGreaterThan(60));
  });

  it('a page that cannot be read keeps its place, and Retry reads it', async () => {
    serve();
    render(inHome(<DisplayView display="s" />));
    await screen.findByText(/130 titles/);
    api.mockRejectedValue(Object.assign(new Error('no'), { status: 400 }));
    await near();
    const alert = await screen.findByRole('alert');
    serve();
    fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(names().length).toBeGreaterThan(60));
  });

  it('one that is not on display says so', async () => {
    api.mockRejectedValue(Object.assign(new Error('none'), { status: 404 }));
    render(inHome(<DisplayView display="s" />));
    expect(await screen.findByTestId('display-gone')).toHaveTextContent('This shelf is not on display');
  });
});
