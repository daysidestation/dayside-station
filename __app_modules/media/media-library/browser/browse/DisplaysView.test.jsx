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
vi.mock('../household/useItemVerbs.jsx', () => ({ useItemVerbs: () => ({ run }), isCollection: ({ type, itemType }) => type === 'album' || itemType === 'container' }));

import { peekApiResource, pollApiResources, primeApiResource, resetApiResourceCache } from '../../../../../frontend/src/lib/hooks/useApiResource.js';
import { PublicAuthContext } from '@/modules/Auth/PublicAuthContext.jsx';
import { DisplaysContext, DisplaysProvider } from './DisplaysProvider.jsx';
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
const inHome = (view) => <MantineProvider><DisplaysContext.Provider value={{ shown: true, visit: displaysVisit('ada') }}>{view}</DisplaysContext.Provider></MantineProvider>;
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
    await waitFor(() => expect(nav.nameEntry).toHaveBeenCalledWith('One'));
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

  it('a tab that is gone gives its address to the one shown in its place', async () => {
    answers({ ...all, any: page('one') });
    render(inHome(<DisplaysView tab="gone" />));
    await screen.findByText('Shelf of one');
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith('displays', { tab: 'one' }));
    expect(nav.replace).toHaveBeenCalledTimes(1);
  });

  it('a tab that is there, a tab still being filled and the page itself keep their address', async () => {
    const { unmount } = render(inHome(<DisplaysView tab="two" />));
    await screen.findByText('Shelf of two');
    unmount();
    render(inHome(<DisplaysView />));
    await screen.findByText('Shelf of two');
    answers({ ...all, any: page('one', { pending: true }) });
    render(inHome(<DisplaysView tab="gone" />));
    await screen.findByText('Shelf of one');
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it('a refresh leaves a row that is being swiped where it is', async () => {
    const { rerender } = render(inHome(<DisplaysView />));
    await screen.findByText('Shelf of one');
    const row = screen.getByRole('tablist');
    row.scrollLeft = 200;
    const calls = api.mock.calls.length;
    answers({ any: page('one', { displays: [{ ...page('one').displays[0], name: 'Newer shelf' }] }) });
    act(() => pollApiResources());
    await screen.findByText('Newer shelf');
    expect(api.mock.calls.length).toBeGreaterThan(calls);
    rerender(inHome(<DisplaysView />));
    expect(row.scrollLeft).toBe(200);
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
  it('plays from a separate button and opens local series as collections', async () => {
    answers({ any: page('one', { displays: [{ id: 'test', name: 'Watch', total: 2, titles: [
      title(1, { id: 'files:video/series', type: 'directory', title: 'Series' }),
      title(2, { id: 'files:video/series/01-first-lesson.mp4', type: 'video', title: '01-first-lesson' }),
    ] }] }) });
    render(inHome(<DisplaysView />));
    fireEvent.click(await screen.findByRole('button', { name: 'Play First Lesson' }));
    expect(run).toHaveBeenCalledWith('playNow', expect.objectContaining({ id: 'files:video/series/01-first-lesson.mp4' }), { via: 'display' });
    expect(screen.queryByRole('button', { name: 'Play Series' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Series' }));
    expect(run).toHaveBeenLastCalledWith('open', expect.objectContaining({ itemType: 'container' }), { via: 'display' });
  });

  it('a heading opens the shelf; a cover opens the title’s page and never plays', async () => {
    render(inHome(<DisplaysView />));
    fireEvent.click(await screen.findByRole('button', { name: 'Shelf of one 2 titles' }));
    expect(nav.push).toHaveBeenCalledWith('display', { display: 'one-shelf' });
    fireEvent.click(screen.getByRole('button', { name: 'Title one1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Title one2' }));
    expect(run.mock.calls.map(([kind, item]) => [kind, item.id])).toEqual([['details', 'plex:one1'], ['open', 'plex:one2']]);
  });
});

describe('waiting, failure, nothing', () => {
  it('waits in the shape this tab had last time', async () => {
    displaysVisit('ada').keepShapes('one', ['t3', 'l1'], ['one', 'two']);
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

  it('signed out, it asks for a sign-in in place of a Retry, stops the clock, and reads when somebody comes back', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    answers({ any: Object.assign(new Error('no'), { status: 401 }) });
    render(inHome(<DisplaysView />));
    expect(await screen.findByText('Sign in to see what is on display')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    api.mockClear();
    await act(async () => { await vi.advanceTimersByTimeAsync(2 * 3_600_000); });
    expect(api).not.toHaveBeenCalled();
    answers(all);
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    await screen.findByText('Shelf of one');
    api.mockClear();
    await act(async () => { await vi.advanceTimersByTimeAsync(31 * 60_000); });
    expect(api).toHaveBeenCalled();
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

  it('a server without On display has nothing on display', async () => {
    answers({ any: Object.assign(new Error('no'), { status: 501 }) });
    render(inHome(<DisplaysView />));
    expect(await screen.findByTestId('displays-empty')).toBeInTheDocument();
  });

  it('with nothing on display it says so', async () => {
    answers({ any: page(null, { tabs: [], displays: [] }) });
    render(inHome(<DisplaysView />));
    expect(await screen.findByTestId('displays-empty')).toBeInTheDocument();
  });
});

describe('the way to Arrange', () => {
  const offered = () => screen.queryByRole('button', { name: 'Arrange' });

  it('is there for who may write, and opens it at the open tab', async () => {
    answers({ any: page('two', { mayArrange: true }) });
    render(inHome(<DisplaysView tab="two" />));
    await screen.findByText('Shelf of two');
    fireEvent.click(offered());
    expect(nav.push).toHaveBeenCalledWith('arrange', { tab: 'two' });
  });

  it('is not there for others, nor with a server that does not say', async () => {
    for (const more of [{ mayArrange: false }, {}]) {
      resetApiResourceCache();
      answers({ any: page('one', more) });
      const { unmount } = render(inHome(<DisplaysView />));
      await screen.findByText('Shelf of one');
      expect(offered()).toBeNull();
      unmount();
    }
  });

  it('is not there from memory with an older server, which has no On display', async () => {
    displaysVisit('ada').keepMayArrange(true);
    api.mockRejectedValue(Object.assign(new Error('no'), { status: 404 }));
    render(inHome(<DisplaysView />));
    await screen.findByTestId('displays-empty');
    expect([offered(), screen.queryByRole('button', { name: 'Arrange what is on display' })]).toEqual([null, null]);
  });

  it('with nothing on display it is where the first thing is put up', async () => {
    answers({ any: page(null, { tabs: [], displays: [], mayArrange: true }) });
    render(inHome(<DisplaysView />));
    fireEvent.click(within(await screen.findByTestId('displays-empty')).getByRole('button', { name: 'Arrange what is on display' }));
    expect(nav.push).toHaveBeenCalledWith('arrange', {});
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
  // The words can be on the page a moment before its end is watched: wait for the watcher.
  const near = async () => {
    await waitFor(() => expect(ask).toBeTypeOf('function'));
    await act(async () => { ask(); });
  };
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
    displaysVisit('ada').keepName('s', 'Shelf');
    render(inHome(<DisplayView display="s" />));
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

  it('a shelf, or its next page, that this viewer may not see says so and offers no Retry', async () => {
    const refused = Object.assign(new Error('no'), { status: 403 });
    serve();
    const { unmount } = render(inHome(<DisplayView display="s" />));
    await screen.findByText(/130 titles/);
    api.mockRejectedValue(refused);
    await near();
    expect(await screen.findByText(/can’t see more titles/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    unmount();
    resetApiResourceCache();
    render(inHome(<DisplayView display="s" />));
    expect(await screen.findByText(/can’t see /)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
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

describe('another person signs in with the page open', () => {
  it('the answers of the other pages go with the first person, also when only the server says who it is', () => {
    const PATH = 'api/v1/media/household/favourites';
    const { rerender, unmount } = render(signedIn('ada', null));
    primeApiResource(PATH, { items: ['of ada'] });
    rerender(signedIn(undefined, null));
    expect(peekApiResource(PATH)).toBeTruthy();
    rerender(signedIn('ben', null));
    expect(peekApiResource(PATH)).toBeUndefined();
    primeApiResource(PATH, { items: ['of ben'] });
    unmount();
    render(signedIn('ada', null));
    expect(peekApiResource(PATH)).toBeUndefined();
  });

  it('Back to a shelf the first opened: its name shows for them while it is read, not for the second', async () => {
    api.mockImplementation(async () => shelf);
    const first = render(signedIn('ada', <DisplayView display="s" />));
    await screen.findByRole('button', { name: 'Title one1' });
    first.unmount();
    resetApiResourceCache();
    api.mockImplementation(() => new Promise(() => {}));
    const again = render(signedIn('ada', <DisplayView display="s" />));
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Shelf of one');
    again.unmount();
    render(signedIn('ben', <DisplayView display="s" />));
    expect(screen.getByRole('heading', { level: 1 }).textContent).not.toContain('Shelf');
    expect(document.body.textContent).not.toContain('Shelf of one');
  });

  const shelf = { date: '2026-01-05', id: 's', pending: false, name: 'Shelf of one', note: null, filledWith: [], order: 'a', total: 1, skip: 0, take: 60, titles: [title('one1')] };
  const signedIn = (owner, view) => <MantineProvider><PublicAuthContext.Provider value={{ owner }}><DisplaysProvider>{view}</DisplaysProvider></PublicAuthContext.Provider></MantineProvider>;
  const views = { tabs: () => <DisplaysView />, shelf: () => <DisplayView display="s" /> };
  it.each([['tabs', 'waiting'], ['tabs', 'failing'], ['shelf', 'waiting'], ['shelf', 'failing']])('%s: nothing of the first is shown or remembered for the second (%s)', async (which, how) => {
    const view = views[which]();
    api.mockImplementation(async (path) => (path.includes('/displays/') ? shelf : page('one')));
    const { rerender } = render(signedIn('ada', view));
    await screen.findByRole('button', { name: 'Title one1' });
    await waitFor(() => expect(JSON.parse(localStorage.getItem('media.displays')).person).toContain('ada'));
    const seen = [];
    const watch = new MutationObserver(() => seen.push(document.body.textContent.includes('Title one1')));
    api.mockImplementation(() => (how === 'waiting' ? new Promise(() => {}) : Promise.reject(Object.assign(new Error('no'), { status: 403 }))));
    watch.observe(document.body, { childList: true, subtree: true });
    rerender(signedIn('ben', view));
    expect(document.body.textContent).not.toMatch(/one1|Shelf of one/);
    await act(() => new Promise((resolve) => { setTimeout(resolve, 100); }));
    watch.disconnect();
    expect(seen).not.toContain(true);
    expect(document.body.textContent).not.toMatch(/one1|Shelf of one/);
    expect(localStorage.getItem('media.displays')).not.toMatch(/ben.*"(shapes|tab)"|"(shapes|tab)".*ben/);
  });
});
