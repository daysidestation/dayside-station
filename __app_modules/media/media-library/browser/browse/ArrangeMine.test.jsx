// "Only for me": a person's own displays beside the household's, on Arrange, in Put on display and on the page.
import React from 'react';
import { MantineProvider } from '@mantine/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const api = vi.hoisted(() => vi.fn());
const nav = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), pop: vi.fn(), goToArea: vi.fn(), nameEntry: vi.fn(), backDestination: 'On display', depth: 2 }));
vi.mock('../../../../../frontend/src/lib/api.mjs', async (original) => ({ ...(await original()), DaysideAPI: api }));
vi.mock('../shell/NavProvider.jsx', () => ({ useNav: () => nav }));
vi.mock('../household/useItemVerbs.jsx', () => ({ useItemVerbs: () => ({ run: vi.fn() }), isCollection: () => false }));
vi.mock('@/lib/ui/useCompactViewport.js', () => ({ useCompactViewport: () => false }));

import { PublicAuthContext } from '@/modules/Auth/PublicAuthContext.jsx';
import { notifySessionChange } from '@/lib/auth.js';
import { resetApiResourceCache } from '../../../../../frontend/src/lib/hooks/useApiResource.js';
import { ArrangeNotices } from './ArrangeNotices.jsx';
import { ArrangeView } from './ArrangeView.jsx';
import { DisplayView } from './DisplayView.jsx';
import { DisplaysContext, DisplaysProvider, useDisplaysVisit } from './DisplaysProvider.jsx';
import { DisplaysView } from './DisplaysView.jsx';
import { PutOnDisplayHost, PutOnDisplayProvider, usePutOnDisplay } from './PutOnDisplay.jsx';
import { bothServers, refused, title } from './arrangeServer.fixture.mjs';
import { whyNot } from './arrangeEdits.js';
import { displaysVisit } from './displaysMemory.js';
import mediaLog from '../logging/mediaLog.js';

const BOTH = { mayArrange: true, mayArrangeMine: true };
const MINE = { mayArrange: false, mayArrangeMine: true };
const HOUSE = { mayArrange: true, mayArrangeMine: false };
let server;
let visits = 0;
let visit;
const inHome = (may, view) => <MantineProvider><DisplaysContext.Provider value={{ shown: true, visit, ...may }}>{view}</DisplaysContext.Provider></MantineProvider>;
async function arrange(may, tab = 'one', display = null) {
  const view = (at, chosen) => inHome(may, <><ArrangeView tab={at} display={chosen} /><ArrangeNotices visit={visit} /></>);
  const page = render(view(tab, display));
  nav.replace.mockImplementation((_, next) => page.rerender(view(next.tab, next.display)));
  await screen.findByRole('button', { name: /^One \d/ });
  return page;
}
const texts = (at) => [...document.querySelectorAll(at)].map((each) => each.textContent);
const tabs = () => texts('.arrange-tab__name');
const standing = () => texts('.arrange-displays .arrange-display__name');
const press = (name, at = screen) => fireEvent.click(at.getByRole('button', { name }));
const inMenu = async (row, name) => { press(`More for ${row}`); fireEvent.click(await screen.findByRole('menuitem', { name })); };
const notice = () => within(screen.getByRole('region', { name: 'Changes to what is on display' }));
const sheet = () => within(screen.getByRole('dialog'));
const choices = (label, at = sheet()) => [...at.getByLabelText(label).options].map((option) => option.textContent);
const choose = (label, value) => fireEvent.change(sheet().getByLabelText(label), { target: { value } });
const typed = (label, value) => fireEvent.change(sheet().getByLabelText(label), { target: { value } });

beforeEach(() => {
  localStorage.clear();
  resetApiResourceCache();
  vi.clearAllMocks();
  nav.replace.mockReset();
  server = bothServers();
  api.mockImplementation(server.answer);
  visit = displaysVisit(`ada${visits += 1}`, `m${visits}`);
});

describe('Arrange', () => {
  it('shows the household\'s first, then their own, and what stands on no tab now', async () => {
    await arrange(BOTH);
    expect(tabs()).toEqual(['One', 'Two', 'Three', 'Four', 'Mine']);
    expect(standing()).toEqual(['Display A', 'Display B', 'Display C', 'Own X']);
    expect(within(screen.getByRole('region', { name: 'Not on a tab now' })).getByRole('button', { name: /^Own Z/ })).toHaveTextContent('Only for me · 4 titles');
    press(/^Mine/);
    expect(standing()).toEqual(['Own Y']);
  });

  it('sends a change of their own to their own, and one of the household\'s to the household\'s', async () => {
    await arrange(BOTH);
    await inMenu('Own X', /^Take off One/);
    await notice().findByText('Took Own X off One');
    expect(server.mine.log).toEqual([['PUT', 'my-display-tabs', { revision: 'r1', tabs: [{ id: 'one', displays: [] }, { id: 'two' }, { id: '~mine' }] }]]);
    expect(server.house.log).toEqual([]);
    await inMenu('Display A', /^Take off One/);
    await notice().findByText('Took Display A off One');
    expect(server.house.log.map(([method, path]) => [method, path])).toEqual([['PUT', 'display-tabs']]);
    expect(server.mine.log).toHaveLength(1);
  });

  it('a new display is for everyone unless only for them is chosen; that choice is made once', async () => {
    await arrange(BOTH);
    press('Add a display');
    expect(choices('For')).toEqual(['For everyone', 'Only for me']);
    expect(sheet().getByLabelText('For')).toHaveValue('house');
    // Those there are already: whose each is.
    expect(within(sheet().getByRole('list')).getAllByRole('button').map((row) => row.textContent)).toEqual(['Display D9 titles', 'Own YOnly for me · 3 titles', 'Own ZOnly for me · 4 titles']);
    choose('For', 'mine');
    typed('New display', 'Rainy');
    press('Make it', sheet());
    await notice().findByText('Made Rainy');
    expect([server.mine.log, server.house.log]).toEqual([[['POST', 'my-displays', { revision: 'r1', name: 'Rainy', tabs: ['one'] }]], []]);
    const settings = within(await screen.findByRole('region', { name: 'Rainy' }));
    expect(settings.getByText('Only for me')).toBeInTheDocument();
    await settings.findByLabelText('Name');
    expect(settings.queryByLabelText('For')).toBeNull();
    expect(settings.getAllByRole('checkbox').map((box) => box.closest('label').textContent)).toEqual(['One', 'Two', 'Mine']);
  });

  it('a new tab of their own stands behind the household\'s and moves among their own only', async () => {
    await arrange(BOTH);
    press('Add a tab');
    choose('For', 'mine');
    typed('Name', 'Later');
    press('Add it', sheet());
    await notice().findByText('Added Later');
    expect(tabs()).toEqual(['One', 'Two', 'Three', 'Four', 'Mine', 'Later']);
    expect(server.house.log).toEqual([]);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Move Later down' })).toHaveAttribute('aria-disabled', 'true'));
    press('Move Later up');
    await notice().findByText('Moved Later up');
    expect(tabs().slice(-2)).toEqual(['Later', 'Mine']);
    expect(screen.getByRole('button', { name: 'Move Later up' })).toHaveAttribute('aria-disabled', 'true');
  });

  it('who may arrange only their own changes nothing of the household\'s', async () => {
    await arrange(MINE);
    expect(tabs()).toEqual(['One', 'Two', 'Mine']);
    expect(standing()).toEqual(['Own X']);
    expect([screen.queryByLabelText('Tab name'), screen.queryByRole('button', { name: 'Remove tab' }), screen.queryByRole('button', { name: 'Move One down' })]).toEqual([null, null, null]);
    press('Add a display');
    expect(sheet().queryByLabelText('For')).toBeNull();
    expect(sheet().getByText('Only for me')).toBeInTheDocument();
    typed('New display', 'Rainy');
    press('Make it', sheet());
    await notice().findByText('Made Rainy');
    expect(server.mine.log[0].slice(0, 2)).toEqual(['POST', 'my-displays']);
    expect(api.mock.calls.filter(([path]) => /media\/(display-tabs|displays\/.*settings)/.test(path))).toEqual([]);
  });

  it('where there is nobody to have their own, it is as it was: no choice, nothing asked for', async () => {
    await arrange(HOUSE);
    expect(tabs()).toEqual(['One', 'Two', 'Three', 'Four']);
    press('Add a display');
    expect([sheet().queryByLabelText('For'), sheet().queryByText('Only for me')]).toEqual([null, null]);
    expect(api.mock.calls.filter(([path]) => path.includes('/my-'))).toEqual([]);
  });

  it('when their own cannot be read, the household\'s can still be arranged', async () => {
    api.mockImplementation((path, ...rest) => (path.includes('/my-') ? Promise.reject(refused(500, {})) : server.answer(path, ...rest)));
    await arrange(BOTH);
    expect(tabs()).toEqual(['One', 'Two', 'Three', 'Four']);
    expect(await screen.findByText('Couldn’t refresh the displays only for you')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });

  it('when the household\'s cannot be read, their own can still be arranged', async () => {
    let down = true;
    api.mockImplementation((path, ...rest) => (down && !path.includes('/my-') ? Promise.reject(refused(500, {})) : server.answer(path, ...rest)));
    await arrange(BOTH);
    expect([tabs(), standing()]).toEqual([['One', 'Two', 'Mine'], ['Own X']]);
    expect(await screen.findByText('Couldn’t refresh the displays for everyone')).toBeInTheDocument();
    await inMenu('Own X', /^Take off One/);
    await notice().findByText('Took Own X off One');
    down = false;
    press('Retry');
    await waitFor(() => expect(tabs()).toEqual(['One', 'Two', 'Three', 'Four', 'Mine']));
    expect(screen.queryByText(/^Couldn’t refresh/)).toBeNull();
  });

  it('says so too when the server could read only their own', async () => {
    api.mockImplementation(async (path, ...rest) => {
      if (!path.includes('/my-')) throw refused(409, { code: 'DISPLAYS_UNREADABLE' });
      const said = await server.answer(path, ...rest);
      return said.tabs && !said.name ? { ...said, tabs: said.tabs.filter((tab) => tab.mine), unread: ['house'] } : said;
    });
    render(inHome(MINE, <ArrangeView tab="~mine" />));
    await screen.findByText('Couldn’t refresh the displays for everyone');
    expect([tabs(), standing()]).toEqual([['Mine'], ['Own Y']]);
  });

  it('logs no name of theirs when a change is refused', async () => {
    const said = vi.spyOn(mediaLog, 'arrangeNotSaved');
    await arrange(BOTH);
    server.mine.fail.push(Object.assign(refused(409, { code: 'ARRANGEMENT_CHANGED', changed: [{ how: 'gone', name: 'Own X' }] }), { message: 'HTTP 409: Conflict - {"changed":[{"name":"Own X"}]}' }));
    await inMenu('Own X', /^Take off One/);
    await waitFor(() => expect(said).toHaveBeenCalledWith(expect.objectContaining({ status: 409, code: 'ARRANGEMENT_CHANGED' })));
    expect(JSON.stringify(said.mock.calls)).not.toMatch(/Own X/);
  });

  it('after a change to the household\'s tabs their own are read again before the next change', async () => {
    await arrange(BOTH);
    const reads = () => api.mock.calls.filter(([path, , method]) => path.startsWith('api/v1/media/my-display-tabs') && (method ?? 'GET') === 'GET').length;
    const before = reads();
    press('Move One down');
    await notice().findByText('Moved One down');
    await waitFor(() => expect(reads()).toBeGreaterThan(before));
  });

  it('never keeps the name of anything of theirs with the page', async () => {
    await arrange(BOTH, '~mine', '~y');
    await screen.findByRole('region', { name: 'Own Y' });
    expect(nav.nameEntry).not.toHaveBeenCalled();
    expect(JSON.stringify(localStorage)).not.toMatch(/Own|"Mine/);
  });
});

it('says why when nobody is signed in any more', () => {
  expect(whyNot(refused(409, { code: 'NOBODY_SIGNED_IN', error: 'Sign in on a phone or computer of your own for this' }))).toBe('Sign in on a phone or computer of your own for this.');
});

describe('Put on display', () => {
  const Menu = ({ item }) => {
    const { offers, open } = usePutOnDisplay();
    return offers(item) ? <button type="button" onClick={() => open(item)}>Put it</button> : <p>Not offered</p>;
  };
  const put = (may) => render(inHome(may, <PutOnDisplayProvider><Menu item={{ ...title('x1'), itemType: 'leaf' }} /><PutOnDisplayHost /></PutOnDisplayProvider>));

  it('lists both, says which are only for them, and saves each where it is kept', async () => {
    put(BOTH);
    press('Put it');
    const own = await sheet().findByRole('button', { name: /^Own X/ });
    expect(own).toHaveTextContent('Only for me');
    expect(own).toHaveAttribute('aria-pressed', 'true');
    expect(sheet().getByRole('button', { name: /^Display A/ })).not.toHaveTextContent('Only for me');
    press(/^Own Y/, sheet());
    await notice().findByText('Put Title x1 on Own Y');
    expect(server.mine.log).toEqual([['PUT', 'my-displays/~y', { revision: 'r1', pins: ['plex:x1'] }]]);
    expect(server.house.log).toEqual([]);
  });

  it('a new one only for them can stand on their own tab', async () => {
    put(BOTH);
    press('Put it');
    await sheet().findByRole('button', { name: /^Own X/ });
    expect(choices('On tab')).toEqual(['One', 'Two', 'Three', 'Four']);
    choose('For', 'mine');
    expect(choices('On tab')).toEqual(['One', 'Two', 'Mine']);
    choose('On tab', '~mine');
    typed('New display', 'Rainy');
    press('Make it', sheet());
    await notice().findByText('Made Rainy with Title x1');
    expect(server.mine.log).toEqual([['POST', 'my-displays', { revision: 'r1', name: 'Rainy', tabs: ['~mine'], pins: ['plex:x1'] }]]);
  });

  it('a name typed by one person is gone for the next', async () => {
    const at = () => inHome(BOTH, <PutOnDisplayProvider><Menu item={{ ...title('x1'), itemType: 'leaf' }} /><PutOnDisplayHost /></PutOnDisplayProvider>);
    const { rerender } = render(at());
    press('Put it');
    await sheet().findByRole('button', { name: /^Own X/ });
    choose('For', 'mine');
    typed('New display', 'Rainy');
    visit = displaysVisit(`ben${visits}`, `n${visits}`);
    rerender(at());
    await sheet().findByRole('button', { name: /^Own X/ });
    expect([sheet().getByLabelText('New display').value, sheet().getByLabelText('For').value]).toEqual(['', 'house']);
  });

  it('each side is there without the other, and it says which is not', async () => {
    for (const [down, there, says] of [['/my-', 'Display A', 'only for you'], ['/display', 'Own X', 'for everyone']]) {
      api.mockImplementation((path, ...rest) => (path.replace('api/v1/media', '').startsWith(down) ? Promise.reject(refused(500, {})) : server.answer(path, ...rest)));
      const { unmount } = put(BOTH);
      press('Put it');
      expect(await sheet().findByRole('button', { name: new RegExp(`^${there}`) })).toBeInTheDocument();
      expect(sheet().getByText(`Couldn’t refresh the displays ${says}`)).toBeInTheDocument();
      unmount();
      resetApiResourceCache();
    }
  });

  it('is there for who may have only their own, with only that; and not for nobody', async () => {
    const { unmount } = put(MINE);
    press('Put it');
    await sheet().findByRole('button', { name: /^Own X/ });
    expect([sheet().queryByRole('button', { name: /^Display A/ }), sheet().queryByLabelText('For')]).toEqual([null, null]);
    unmount();
    put({ mayArrange: false, mayArrangeMine: false });
    expect(screen.getByText('Not offered')).toBeInTheDocument();
  });
});

describe('On display', () => {
  const shelf = (id, name, more = {}) => ({ id, name, note: null, total: 1, titles: [title(id.replace('~', 'o'))], ...more });
  const page = (tab, more = {}) => ({ date: '2026-01-05', pending: false, tab, tabs: [{ id: 'one', name: 'One' }, { id: 'two', name: 'Two' }], displays: [shelf('a', 'Shelf A')], ...more });
  const theirs = (tab) => page(tab, {
    mayArrange: false, mayArrangeMine: true, tabs: [{ id: 'one', name: 'One' }, { id: 'two', name: 'Two' }, { id: '~mine', name: 'Mine', mine: true }],
    displays: tab === '~mine' ? [shelf('~y', 'Own Y', { mine: true })] : [shelf('a', 'Shelf A'), shelf('~x', 'Own X', { mine: true })],
  });
  const tabOf = (path) => new URLSearchParams(path.split('#')[0].split('?')[1]).get('tab') ?? 'one';

  it('marks their own shelves, offers Arrange, and keeps the name of their tab out of the page', async () => {
    api.mockImplementation(async (path) => theirs(tabOf(path)));
    render(inHome(MINE, <DisplaysView tab="~mine" />));
    expect(within(await screen.findByRole('region', { name: 'Own Y' })).getByRole('heading')).toHaveTextContent('Only for me');
    expect(screen.getByRole('button', { name: 'Arrange' })).toBeInTheDocument();
    expect(nav.nameEntry).not.toHaveBeenCalled();
    expect(JSON.stringify(localStorage)).not.toMatch(/Own Y|"Mine/);
  });

  it('says which part could not be read, and does not give up the tab they were on', async () => {
    api.mockImplementation(async () => ({ ...theirs('~mine'), tabs: theirs('~mine').tabs.slice(2), unread: ['house'] }));
    const { unmount } = render(inHome(MINE, <DisplaysView tab="two" />));
    await screen.findByText('Own Y');
    expect(screen.getByText('Couldn’t refresh the displays for everyone')).toBeInTheDocument();
    expect([nav.replace.mock.calls, visit.tab()]).toEqual([[], null]);
    unmount();
    resetApiResourceCache();
    api.mockImplementation(async () => ({ ...page('one'), unread: ['mine'] }));
    render(inHome(MINE, <DisplaysView tab="one" />));
    expect(await screen.findByText('Couldn’t refresh the displays only for you')).toBeInTheDocument();
  });

  it('a title opened from a display of theirs is logged without which it was', async () => {
    const said = vi.spyOn(mediaLog, 'displayTitleOpened');
    api.mockImplementation(async (path) => theirs(tabOf(path)));
    render(inHome(MINE, <DisplaysView tab="one" />));
    for (const [shelf, name] of [['Shelf A', /^Title a/], ['Own X', /^Title ox/]]) fireEvent.click(within(await screen.findByRole('region', { name: shelf })).getByRole('button', { name }));
    expect(said.mock.calls.map(([data]) => [data.display, data.contentId])).toEqual([['a', 'plex:a'], ['~x', undefined]]);
  });

  it('opened whole, a shelf offers Arrange to who may arrange that one', async () => {
    const whole = (id) => ({ date: '2026-01-05', id, pending: false, name: 'Whole', note: null, filledWith: [], order: 'o', total: 1, skip: 0, take: 60, titles: [title('a1')] });
    api.mockImplementation(async (path) => whole(path.includes('~') || path.includes('%7E') ? '~x' : 'a'));
    const offered = async (may, id) => {
      const { unmount } = render(inHome(may, <DisplayView display={id} />));
      await screen.findByRole('heading', { name: 'Whole' });
      const said = [Boolean(screen.queryByRole('button', { name: 'Arrange' })), Boolean(screen.queryByText(/^Only for me/))];
      unmount();
      return said;
    };
    expect([await offered(MINE, 'a'), await offered(MINE, '~x'), await offered(HOUSE, 'a')]).toEqual([[false, false], [true, true], [true, false]]);
    expect(nav.nameEntry.mock.calls).toEqual([['Whole'], ['Whole']]);
  });

  it('when the person changes with a tab of theirs open, everything of theirs goes at once and the first tab opens', async () => {
    let who = 'ada';
    let hold = null;
    api.mockImplementation(async (path) => { await hold; return who === 'ada' ? theirs(tabOf(path)) : page(tabOf(path) === '~mine' ? 'one' : tabOf(path), { mayArrange: false }); });
    const Entry = () => <p>{String(useDisplaysVisit().mayArrangeMine)}</p>;
    const as = (owner, tab = '~mine') => <MantineProvider><PublicAuthContext.Provider value={{ owner }}><DisplaysProvider><DisplaysView tab={tab} /><Entry /></DisplaysProvider></PublicAuthContext.Provider></MantineProvider>;
    const { rerender } = render(as('ada'));
    await screen.findByText('Own Y');
    nav.replace.mockImplementation((_, next) => rerender(as(null, next.tab)));
    let come;
    hold = new Promise((done) => { come = done; });
    who = null;
    act(() => notifySessionChange());
    rerender(as(null));
    // Before the answer for the next one has come.
    expect(document.body.textContent).not.toMatch(/Own|Mine/);
    await act(async () => come());
    await screen.findByText('Shelf A');
    expect(screen.getByRole('tab', { selected: true })).toHaveTextContent('One');
    expect(nav.replace).toHaveBeenLastCalledWith('displays', { tab: 'one' });
    expect(screen.queryByRole('button', { name: 'Arrange' })).toBeNull();
    expect(document.body.textContent).not.toMatch(/Own|Mine/);
  });

  it('the menu has the entry for who may put up only their own, before anything is there', async () => {
    api.mockResolvedValue({ ...page(null), tabs: [], displays: [], mayArrange: false, mayArrangeMine: true });
    const Shown = () => <output>{String(useDisplaysVisit().shown)}</output>;
    render(<PublicAuthContext.Provider value={{ owner: 'ada' }}><DisplaysProvider><Shown /></DisplaysProvider></PublicAuthContext.Provider>);
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('true'));
  });
});
