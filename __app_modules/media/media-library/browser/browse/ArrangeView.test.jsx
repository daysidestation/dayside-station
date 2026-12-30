// Arrange: the tabs and what stands on them. Every change is saved at once, can be undone, and is never shown as saved when it is not.
import React from 'react';
import { MantineProvider } from '@mantine/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const api = vi.hoisted(() => vi.fn());
const nav = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), pop: vi.fn(), goToArea: vi.fn(), nameEntry: vi.fn(), backDestination: 'On display', depth: 2 }));
const open = vi.hoisted(() => vi.fn());
const compact = vi.hoisted(() => ({ is: false }));
vi.mock('../../../../../frontend/src/lib/api.mjs', async (original) => ({ ...(await original()), DaysideAPI: api }));
vi.mock('../shell/NavProvider.jsx', () => ({ useNav: () => nav }));
vi.mock('../household/useItemVerbs.jsx', () => ({ useItemVerbs: () => ({ run: open }), isCollection: () => false }));
vi.mock('@/lib/ui/useCompactViewport.js', () => ({ useCompactViewport: () => compact.is }));

import { resetApiResourceCache } from '../../../../../frontend/src/lib/hooks/useApiResource.js';
import { DisplaysContext } from './DisplaysProvider.jsx';
import { displaysVisit } from './displaysMemory.js';
import { arrangeServer, refused } from './arrangeServer.fixture.mjs';
import { ArrangeNotices } from './ArrangeNotices.jsx';
import { ArrangeView } from './ArrangeView.jsx';
import { whyNot } from './arrangeEdits.js';

let server;
let visits = 0;
let visit;
let may;
const view = (tab, display = null) => <MantineProvider><DisplaysContext.Provider value={{ shown: true, visit, mayArrange: may }}><ArrangeView tab={tab} display={display} /><ArrangeNotices visit={visit} /></DisplaysContext.Provider></MantineProvider>;
async function arrange(tab = 'one', display = null) {
  const page = render(view(tab, display));
  nav.replace.mockImplementation((_, next) => page.rerender(view(next.tab, next.display)));
  await screen.findByRole('heading', { level: 1, name: 'Arrange' });
  await screen.findByRole('button', { name: /^One 3 displays/ });
  return page;
}
const heads = () => [...document.querySelectorAll('.arrange-tab__open')].map((head) => head.textContent);
const standing = () => [...document.querySelectorAll('.arrange-displays .arrange-display__name')].map((name) => name.textContent);
const press = (name) => fireEvent.click(screen.getByRole('button', { name }));
const inMenu = async (row, name) => { press(`More for ${row}`); fireEvent.click(await screen.findByRole('menuitem', { name })); };
const notice = () => screen.getByRole('region', { name: 'Changes to what is on display' });
const type = (label, value) => { const field = screen.getByLabelText(label); fireEvent.change(field, { target: { value } }); return field; };
const settled = () => waitFor(() => expect(screen.queryByText('Saving…')).toBeNull());

beforeEach(() => {
  localStorage.clear();
  resetApiResourceCache();
  vi.clearAllMocks();
  nav.replace.mockReset();
  compact.is = false;
  nav.depth = 2;
  may = true;
  server = arrangeServer();
  api.mockImplementation(server.answer);
  visit = displaysVisit(`ada${visits += 1}`, `t${visits}`);
});

describe('the tabs', () => {
  it('lists all, hidden and out of date too, one open in its place', async () => {
    await arrange();
    expect(heads()).toEqual(['One3 displays', 'Two1 display · Until 6 January', 'Three0 displays · Hidden', 'Four1 display · Back 1 June']);
    expect(standing()).toEqual(['Display A', 'Display B', 'Display C']);
    press(/^Two/);
    expect(nav.replace).toHaveBeenLastCalledWith('arrange', { tab: 'two' }, { keepPlace: true });
    expect(standing()).toEqual(['Display B']);
    press(/^Two/);
    expect([standing(), screen.getByRole('button', { name: /^Two/ }).getAttribute('aria-expanded')]).toEqual([[], 'false']);
    press(/^Two/);
    expect(standing()).toEqual(['Display B']);
  });

  it('moves with the buttons, keeps the focus, saves at once and undoes', async () => {
    await arrange();
    const down = screen.getByRole('button', { name: 'Move One down' });
    down.focus();
    fireEvent.click(down);
    expect(heads()[0]).toMatch(/^Two/);
    expect(screen.getByText('Saving…')).toBeInTheDocument();
    await within(notice()).findByText('Moved One down');
    expect(server.log).toEqual([['PUT', 'display-tabs', { revision: 'r1', tabs: [{ id: 'two' }, { id: 'one' }, { id: 'three' }, { id: 'four' }] }]]);
    await waitFor(() => expect(down).toHaveFocus());
    press(/^Undo/);
    await within(notice()).findByText(/^Undone/);
    expect(heads()[0]).toMatch(/^One/);
    expect(server.log.at(-1)).toEqual(['POST', 'display-tabs/undo', { revision: 'r2' }]);
    expect(within(notice()).queryByRole('button', { name: /^Undo/ })).toBeNull();
  });

  it('undoes one step after another, each by its name, as far as this visit goes', async () => {
    await arrange();
    press('Move One down');
    await within(notice()).findByText('Moved One down');
    fireEvent.keyDown(type('Tab name', 'First'), { key: 'Enter' });
    await within(notice()).findByText('Renamed One to First');
    press('Undo: Renamed One to First');
    await within(notice()).findByText('Undone: Renamed One to First. Before that: Moved One down.');
    press('Undo: Moved One down');
    await within(notice()).findByText('Undone: Moved One down.');
    expect(within(notice()).queryByRole('button', { name: /^Undo/ })).toBeNull();
    expect(server.tabs().map(({ name }) => name)).toEqual(['One', 'Two', 'Three', 'Four']);
  });

  it('undoes no further than where somebody else changed something', async () => {
    await arrange();
    press('Move One down');
    await within(notice()).findByText('Moved One down');
    server.elsewhere((was) => ({ ...was, tabs: was.tabs.map((tab) => (tab.id === 'three' ? { ...tab, name: 'Third' } : tab)) }), [{ tab: 'three', name: 'Third', how: 'changed' }]);
    fireEvent.keyDown(type('Tab name', 'First'), { key: 'Enter' });
    await within(notice()).findByRole('alert');
    press('Try again');
    await within(notice()).findByText('Renamed One to First');
    press('Undo: Renamed One to First');
    await within(notice()).findByText('Undone: Renamed One to First.');
    expect(within(notice()).queryByRole('button', { name: /^Undo/ })).toBeNull();
    expect(server.tabs().map(({ name }) => name)).toEqual(['Two', 'One', 'Third', 'Four']);
  });

  it('an undo whose answer was lost is not made twice', async () => {
    await arrange();
    press('Move One down');
    await within(notice()).findByText('Moved One down');
    api.mockImplementation(async (...sent) => { const answer = await server.answer(...sent); if (sent[2] !== 'POST') return answer; api.mockImplementation(server.answer); throw Object.assign(new Error('lost'), { restart: true }); });
    press(/^Undo/);
    await within(notice()).findByRole('alert');
    press('Try again');
    await waitFor(() => expect(screen.getByText('Changes save as you go')).toBeInTheDocument());
    expect([within(notice()).queryByRole('alert'), heads()[0]]).toEqual([null, 'One3 displays']);
  });

  it('at the end of the list there is no further to move', async () => {
    await arrange();
    press('Move One up');
    expect([screen.getByRole('button', { name: 'Move One up' }).getAttribute('aria-disabled'), server.log]).toEqual(['true', []]);
  });

  it('is named by leaving the field or Enter; without a name nothing is saved, and Escape puts the old one back', async () => {
    await arrange();
    fireEvent.blur(type('Tab name', '  '));
    expect([screen.getByText('It needs a name'), server.log]).toEqual([expect.anything(), []]);
    fireEvent.keyDown(screen.getByLabelText('Tab name'), { key: 'Escape' });
    expect(screen.getByLabelText('Tab name')).toHaveValue('One');
    fireEvent.keyDown(type('Tab name', ' First '), { key: 'Enter' });
    expect(heads()[0]).toMatch(/^First/);
    await within(notice()).findByText('Renamed One to First');
    expect(server.log).toEqual([['PUT', 'display-tabs', { revision: 'r1', tabs: [{ id: 'one', name: 'First' }, { id: 'two' }, { id: 'three' }, { id: 'four' }] }]]);
  });

  it('a name typed is saved when the page is left without leaving the field', async () => {
    const page = await arrange();
    type('Tab name', 'First');
    page.unmount();
    await waitFor(() => expect(server.tabs()[0].name).toBe('First'));
  });

  it('a name typed is saved when the app goes to the background, and the page may close without asking', async () => {
    await arrange();
    type('Tab name', 'First');
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    fireEvent(document, new Event('visibilitychange'));
    delete document.visibilityState;
    await waitFor(() => expect(server.tabs()[0].name).toBe('First'));
    expect(api.mock.calls.find(([, , method]) => method === 'PUT')[3]).toEqual({ keepalive: true });
  });

  it('a name typed is saved when the window closes', async () => {
    await arrange();
    type('Tab name', 'First');
    const closing = new Event('beforeunload', { cancelable: true });
    fireEvent(window, closing);
    expect(closing.defaultPrevented).toBe(false);
    fireEvent(window, new Event('pagehide'));
    await waitFor(() => expect(server.tabs()[0].name).toBe('First'));
  });

  it('Enter that takes a word of an input method saves nothing yet', async () => {
    await arrange();
    const field = type('Tab name', 'ふゆ');
    fireEvent.keyDown(field, { key: 'Enter', isComposing: true });
    fireEvent.keyDown(field, { key: 'Enter', keyCode: 229 });
    expect([server.log, field.value]).toEqual([[], 'ふゆ']);
    fireEvent.keyDown(field, { key: 'Enter' });
    await waitFor(() => expect(server.tabs()[0].name).toBe('ふゆ'));
  });

  it('is shown always, on certain dates or not at all', async () => {
    await arrange();
    const shown = () => within(screen.getByRole('group', { name: 'The tab One' })).getByLabelText('Shown');
    fireEvent.change(shown(), { target: { value: 'dates' } });
    await within(notice()).findByText('One is shown on certain dates');
    expect(server.tabs()[0]).toMatchObject({ up: { from: '01-05', to: '02-05' }, hidden: false });
    const from = screen.getByRole('group', { name: 'From' });
    fireEvent.change(within(from).getByLabelText('Month'), { target: { value: 'christmas' } });
    await waitFor(() => expect(server.tabs()[0].up).toEqual({ from: 'christmas', to: '02-05' }));
    expect(within(from).queryByLabelText('Day')).toBeNull();
    fireEvent.change(shown(), { target: { value: 'hidden' } });
    await within(notice()).findByText('One is hidden');
    expect(server.tabs()[0]).toMatchObject({ hidden: true, up: { from: 'christmas' } });
    fireEvent.change(shown(), { target: { value: 'always' } });
    await within(notice()).findByText('One is always shown');
    expect(server.tabs()[0]).toMatchObject({ hidden: false, up: null });
  });

  it('a field somebody is in stays there while a change is saved, for a tab and for a display', async () => {
    await arrange();
    for (const [at, said] of [[() => screen.getByRole('group', { name: 'The tab One' }), 'One'], [() => screen.getByRole('region', { name: 'Display A' }), 'Display A']]) {
      fireEvent.change(await within(at()).findByLabelText('Shown'), { target: { value: 'dates' } });
      const month = within(within(at()).getByRole('group', { name: 'From' })).getByLabelText('Month');
      month.focus();
      const values = [];
      const seer = new MutationObserver(() => values.push(within(at()).getByLabelText('Shown').value));
      seer.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
      await within(notice()).findByText(`${said} is shown on certain dates`);
      await settled();
      seer.disconnect();
      // The value from before the change is not drawn once more.
      expect([said, [...new Set(values)]]).toEqual([said, ['dates']]);
      expect(month).toBeInTheDocument();
      expect(month).toHaveFocus();
    }
  });

  it('is removed with its displays kept, and the focus goes to the one in its place', async () => {
    await arrange();
    press('Remove tab');
    await within(notice()).findByText('Removed One. Its displays are kept');
    expect([server.tabs().map(({ id }) => id), server.displays()]).toEqual([['two', 'three', 'four'], expect.objectContaining({ length: 4 })]);
    await waitFor(() => expect(screen.getByRole('button', { name: /^Two/ })).toHaveFocus());
  });

  it('is added by its name, and opens', async () => {
    await arrange();
    press('Add a tab');
    const sheet = screen.getByRole('dialog', { name: 'Add a tab' });
    fireEvent.change(within(sheet).getByLabelText('Name'), { target: { value: 'Five' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Add it' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await within(notice()).findByText('Added Five');
    expect(server.log[0][2].tabs.at(-1)).toEqual({ name: 'Five', displays: [] });
    expect(screen.getByLabelText('Tab name')).toHaveValue('Five');
  });
});

describe('what stands on a tab', () => {
  it('moves, comes off and goes on by its menu, the display kept', async () => {
    await arrange();
    await inMenu('Display A', 'Move down');
    expect(standing()).toEqual(['Display B', 'Display A', 'Display C']);
    await settled();
    await inMenu('Display A', /^Take off One/);
    await within(notice()).findByText('Took Display A off One');
    expect([server.tabs()[0].displays, server.displays()]).toEqual([['b', 'c'], expect.objectContaining({ length: 4 })]);
    press('Add a display');
    const sheet = screen.getByRole('dialog', { name: 'Add to One' });
    expect(within(sheet).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['Display A9 titles', 'Display D9 titles']);
    fireEvent.click(within(sheet).getByRole('button', { name: /Display D/ }));
    await within(notice()).findByText('Put Display D on One');
    expect(server.tabs()[0].displays).toEqual(['b', 'c', 'd']);
  });

  it('is deleted off every tab, and undone', async () => {
    await arrange();
    await inMenu('Display B', /^Delete this display/);
    expect(heads().slice(0, 2)).toEqual(['One2 displays', 'Two0 displays · Until 6 January']);
    await within(notice()).findByText('Deleted Display B');
    expect(server.log).toEqual([['DELETE', 'displays/b', {}]]);
    press(/^Undo/);
    await within(notice()).findByText(/^Undone/);
    expect(standing()).toEqual(['Display A', 'Display B', 'Display C']);
  });

  it('a new one is made by its name', async () => {
    await arrange();
    press('Add a display');
    fireEvent.change(screen.getByLabelText('New display'), { target: { value: 'Rainy days' } });
    press('Make it');
    expect(standing().at(-1)).toBe('Rainy days');
    await within(notice()).findByText('Made Rainy days');
    expect(server.log).toEqual([['POST', 'displays', { revision: 'r1', name: 'Rainy days', tabs: ['one'] }]]);
    expect(standing()).toHaveLength(4);
  });

  it.each([['Back is pressed', () => press('On display')], ['the page is gone', (page) => page.unmount()]])('a new one opens nothing when %s before the answer', async (_, leave) => {
    compact.is = true;
    const page = await arrange();
    let answer;
    api.mockImplementation(async (...sent) => { if (sent[2] === 'POST') await new Promise((resolve) => { answer = resolve; }); return server.answer(...sent); });
    press('Add a display');
    fireEvent.change(screen.getByLabelText('New display'), { target: { value: 'Rainy days' } });
    press('Make it');
    await waitFor(() => expect(answer).toBeTruthy());
    leave(page);
    await act(async () => { answer(); await new Promise((resolve) => { setTimeout(resolve, 50); }); });
    expect([server.displays().at(-1).name, nav.push.mock.calls]).toEqual(['Rainy days', []]);
  });

  it('has grips on a computer only', async () => {
    const page = await arrange();
    expect(within(screen.getByTestId('arrange-view').querySelector('.arrange-list')).getAllByRole('button', { name: /^Drag/ })).toHaveLength(7);
    page.unmount();
    compact.is = true;
    await arrange();
    expect(screen.queryByRole('button', { name: /^Drag/ })).toBeNull();
  });
});

describe('what cannot be saved', () => {
  it('stays on the page as not saved, holds back the ones after it, and is tried again', async () => {
    await arrange();
    server.fail.push(refused(500, {}));
    press('Move One down');
    await within(notice()).findByRole('alert');
    expect(within(notice()).getByRole('alert')).toHaveTextContent('Not saved: Moved One down. The server could not save it.');
    expect([heads()[0], screen.getByText('Not saved')]).toEqual([expect.stringMatching(/^Two/), expect.anything()]);
    fireEvent.keyDown(type('Tab name', 'First'), { key: 'Enter' });
    expect(within(notice()).getByRole('alert')).toHaveTextContent('1 more change waits for this.');
    expect([server.log.length, heads()[1]]).toEqual([1, 'First3 displays']);
    press('Try again');
    await within(notice()).findByText('Renamed One to First');
    expect(server.tabs().map(({ name }) => name)).toEqual(['Two', 'First', 'Three', 'Four']);
  });

  it('can be dropped, and what waited is saved', async () => {
    await arrange();
    server.fail.push(Object.assign(new Error('no network'), { transient: true, restart: true }));
    press('Move One down');
    expect(await within(notice()).findByRole('alert')).toHaveTextContent('The server did not answer.');
    fireEvent.keyDown(type('Tab name', 'First'), { key: 'Enter' });
    press('Drop this change');
    await within(notice()).findByText('Renamed One to First');
    expect(server.tabs().map(({ name }) => name)).toEqual(['First', 'Two', 'Three', 'Four']);
  });

  it('somebody else was first: says what they changed, shows it, and makes the change on top of it', async () => {
    await arrange();
    server.elsewhere((was) => ({ ...was, tabs: was.tabs.map((tab) => (tab.id === 'two' ? { ...tab, name: 'Second' } : tab)) }), [{ tab: 'two', name: 'Second', how: 'changed' }]);
    fireEvent.keyDown(type('Tab name', 'First'), { key: 'Enter' });
    expect(await within(notice()).findByRole('alert')).toHaveTextContent('Not saved: Renamed One to First. Somebody else changed this in the meantime: the tab Second has changed.');
    await waitFor(() => expect(heads().slice(0, 2)).toEqual(['First3 displays', 'Second1 display · Until 6 January']));
    press('Try again');
    await within(notice()).findByText('Renamed One to First');
    expect(server.tabs().map(({ name }) => name)).toEqual(['First', 'Second', 'Three', 'Four']);
  });

  it('what is being typed stays when the page is read again', async () => {
    await arrange();
    const field = type('Tab name', 'Half a na');
    server.elsewhere((was) => ({ ...was, tabs: was.tabs.map((tab) => (tab.id === 'one' ? { ...tab, name: 'Uno' } : tab)) }), null);
    fireEvent.click(screen.getByRole('button', { name: 'Move One down' }));
    await within(notice()).findByRole('alert');
    await screen.findByRole('button', { name: /^Uno/ });
    expect([field.isConnected, field.value]).toEqual([true, 'Half a na']);
  });

  it('its tab is gone: that is said, and there is nothing to try again', async () => {
    await arrange();
    server.elsewhere((was) => ({ ...was, tabs: was.tabs.slice(1) }), [{ tab: 'one', name: 'One', how: 'gone' }]);
    fireEvent.keyDown(type('Tab name', 'First'), { key: 'Enter' });
    expect(await within(notice()).findByRole('alert')).toHaveTextContent('the tab One is gone');
    expect(within(notice()).queryByRole('button', { name: 'Try again' })).toBeNull();
    press('Drop this change');
    expect(heads()[0]).toMatch(/^Two/);
  });

  it('saved, but the answer was lost: it is not made twice', async () => {
    await arrange();
    api.mockImplementation(async (...sent) => { const answer = await server.answer(...sent); if (sent[2] !== 'PUT') return answer; api.mockImplementation(server.answer); throw Object.assign(new Error('lost'), { restart: true }); });
    press('Move One down');
    await within(notice()).findByRole('alert');
    press('Try again');
    await waitFor(() => expect(screen.getByText('Changes save as you go')).toBeInTheDocument());
    expect([heads()[1], server.tabs()[1].id]).toEqual(['One3 displays', 'one']);
  });

  it.each([['Add a tab', 'Name', 'Add it', 'PUT', 'tab'], ['Add a display', 'New display', 'Make it', 'POST', 'display']])('%s, saved but the answer was lost: there is one of it', async (open, label, action, method, kind) => {
    await arrange();
    api.mockImplementation(async (...sent) => {
      const answer = await server.answer(...sent);
      if (sent[2] !== method) return answer;
      server.changed = [{ [kind]: 'made', name: 'Five', how: 'added' }];
      api.mockImplementation(server.answer);
      throw Object.assign(new Error('lost'), { restart: true });
    });
    press(open);
    fireEvent.change(within(screen.getByRole('dialog')).getByLabelText(label), { target: { value: 'Five' } });
    press(action);
    await within(notice()).findByRole('alert');
    press('Try again');
    await waitFor(() => expect(screen.getByText('Changes save as you go')).toBeInTheDocument());
    expect([...server.tabs(), ...server.displays()].filter(({ name }) => name === 'Five')).toHaveLength(1);
    expect(within(document.querySelector('.arrange-list')).getAllByText('Five')).toHaveLength(1);
  });

  it('outlasts the page: back on Arrange it is still there', async () => {
    const page = await arrange();
    server.fail.push(refused(500, {}));
    press('Move One down');
    await within(notice()).findByRole('alert');
    page.unmount();
    await arrange();
    expect([heads()[0], within(notice()).getByRole('alert')]).toEqual([expect.stringMatching(/^Two/), expect.anything()]);
  });

  it('an undo that comes too late says so', async () => {
    await arrange();
    press('Move One down');
    await within(notice()).findByText('Moved One down');
    server.elsewhere((was) => was, null);
    press(/^Undo/);
    expect(await within(notice()).findByRole('alert')).toHaveTextContent('Not undone: Moved One down. Somebody else changed this in the meantime.');
    press('Leave it');
    expect(within(notice()).queryByRole('alert')).toBeNull();
  });
});

describe('one display', () => {
  const settings = () => screen.getByTestId('arrange-settings');
  const titles = () => [...settings().querySelectorAll('.arrange-title .arrange-display__name')].map((name) => name.textContent);
  const show = async (display = 'a') => { const page = await arrange('one', display); await within(settings()).findByLabelText('Name'); return page; };
  const last = () => server.log.at(-1);
  const pinned = (name) => within(settings()).getByRole('button', { name: `Keep ${name} at the front` }).getAttribute('aria-pressed');

  it('beside the list is the first of the open tab, or the one chosen, as it looks now', async () => {
    await arrange();
    expect(await within(settings()).findByRole('heading', { level: 2, name: 'Display A' })).toBeInTheDocument();
    fireEvent.click(await within(settings()).findByRole('button', { name: 'Title a1' }));
    expect(open).toHaveBeenCalledWith('details', expect.objectContaining({ id: 'plex:a1' }), { via: 'display' });
    press(/^Display B/);
    expect(nav.replace).toHaveBeenLastCalledWith('arrange', { tab: 'one', display: 'b' }, { keepPlace: true });
    await waitFor(() => expect(titles()[0]).toBe('Title b1'));
    expect(titles()).toHaveLength(6);
    press('Show all 9');
    expect(titles()).toHaveLength(9);
  });

  it('on a phone Back of one display opened by its address is the list with its tab open', async () => {
    compact.is = true;
    nav.depth = 1;
    render(view(null, 'b'));
    await screen.findByRole('heading', { level: 1, name: 'Display B' });
    expect(screen.getByTestId('arrange-back')).toHaveTextContent('One');
    fireEvent.click(screen.getByTestId('arrange-back'));
    expect([nav.replace.mock.calls, nav.pop.mock.calls]).toEqual([[['arrange', { tab: 'one' }]], []]);
  });

  it('on a phone it is a page of its own', async () => {
    compact.is = true;
    await arrange();
    expect(screen.queryByTestId('arrange-settings')).toBeNull();
    press(/^Display B/);
    expect(nav.push).toHaveBeenCalledWith('arrange', { tab: 'one', display: 'b' });
    render(view('one', 'b'));
    expect(await screen.findByRole('heading', { level: 1, name: 'Display B' })).toBeInTheDocument();
    expect(nav.nameEntry).toHaveBeenLastCalledWith('Display B');
  });

  it('without a tab in the address, the one it stands on is open', async () => {
    render(view(null, 'c'));
    expect(await screen.findByRole('heading', { level: 2, name: 'Display C' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^One/ }).getAttribute('aria-expanded')).toBe('true');
  });

  it('its name, how often it changes, its rows and dates are saved one by one, only what differs', async () => {
    await show();
    fireEvent.keyDown(type('Name', 'Winter'), { key: 'Enter' });
    expect(standing()[0]).toBe('Winter');
    await within(notice()).findByText('Renamed Display A to Winter');
    expect(last()).toEqual(['PUT', 'displays/a', { revision: 'r1', name: 'Winter', take: 60 }]);
    fireEvent.change(screen.getByLabelText('Changes'), { target: { value: 'weekly' } });
    await within(notice()).findByText('Winter changes every Monday');
    expect(last()[2]).toEqual({ revision: 'r2', turn: 'weekly', take: 60 });
    fireEvent.change(screen.getByLabelText('Rows'), { target: { value: '2' } });
    await within(notice()).findByText('Winter has two rows');
    expect(last()[2]).toEqual({ revision: 'r3', rows: 2, take: 60 });
    fireEvent.change(within(settings()).getByLabelText('Shown'), { target: { value: 'dates' } });
    await within(notice()).findByText('Winter is shown on certain dates');
    expect(last()[2]).toEqual({ revision: 'r4', up: { from: '01-05', to: '02-05' }, take: 60 });
    press(/^Undo/);
    await within(notice()).findByText(/^Undone/);
    await waitFor(() => expect(within(settings()).getByLabelText('Shown')).toHaveValue('always'));
  });

  it('is put on tabs and taken off, and says what fills it', async () => {
    await show();
    const on = within(settings()).getByRole('group', { name: 'On tabs' });
    expect(within(on).getAllByRole('checkbox').map(({ checked }) => checked)).toEqual([true, false, false, false]);
    fireEvent.click(within(on).getByRole('checkbox', { name: 'Two' }));
    await within(notice()).findByText('Put Display A on Two');
    expect(server.tabs()[1].displays).toEqual(['b', 'a']);
    fireEvent.click(within(on).getByRole('checkbox', { name: 'One' }));
    await waitFor(() => expect(server.tabs()[0].displays).toEqual(['b', 'c']));
    expect(within(settings()).getByText('Collection · 9 titles')).toBeInTheDocument();
    press('Take out List a');
    await within(notice()).findByText('Took out List a');
    expect(last()[2]).toMatchObject({ lines: [], take: 60 });
    expect(within(settings()).getByText('Only the titles pinned here')).toBeInTheDocument();
  });

  it('says that the pinned titles are the ones in order', async () => {
    await show();
    expect(within(settings()).getByText('Pinned titles stand first, in the order you give them.')).toBeInTheDocument();
  });

  it('a pinned title moves among the pinned ones', async () => {
    await show();
    await inMenu('Title a1', 'Move down');
    await within(notice()).findByText('Moved Title a1 down');
    expect(last()[2]).toEqual({ revision: 'r1', pins: ['plex:a2', 'plex:a1'], take: 60 });
    press('More for Title a1');
    expect(await screen.findByRole('menuitem', { name: 'Move down' })).toBeDisabled();
  });

  it('one that is not pinned has no place of its own to move from: it is pinned, alone', async () => {
    await show();
    press('Show all 9');
    press('More for Title a8');
    const menu = await screen.findByRole('menu');
    expect(within(menu).getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Pin to the front', expect.stringMatching(/^Take out of this display/)]);
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Pin to the front' }));
    await within(notice()).findByText('Title a8 stays at the front');
    expect(last()[2]).toEqual({ revision: 'r1', pins: ['plex:a1', 'plex:a2', 'plex:a8'], take: 60 });
  });

  it('a title is pinned after the others that are, and let go', async () => {
    await show();
    expect([pinned('Title a2'), pinned('Title a6')]).toEqual(['true', 'false']);
    press('Keep Title a6 at the front');
    expect([titles()[2], pinned('Title a6')]).toEqual(['Title a6', 'true']);
    await within(notice()).findByText('Title a6 stays at the front');
    expect(last()[2].pins).toEqual(['plex:a1', 'plex:a2', 'plex:a6']);
    press('Keep Title a1 at the front');
    await waitFor(() => expect(last()[2].pins).toEqual(['plex:a2', 'plex:a6']));
  });

  it('a title is taken out and put back', async () => {
    await show();
    await inMenu('Title a1', /^Take out of this display/);
    expect(titles()[0]).toBe('Title a2');
    await within(notice()).findByText('Left Title a1 out of Display A from now on');
    expect(last()[2]).toEqual({ revision: 'r1', pins: ['plex:a2'], leaveOut: ['plex:aout', 'plex:a1'], take: 60 });
    press('Put Title a1 back');
    await within(notice()).findByText('Put back Title a1');
    expect([last()[2].leaveOut, screen.queryByRole('button', { name: 'Put Title a1 back' })]).toEqual([['plex:aout'], null]);
  });

  it('a title only its pin held is pinned again when it is put back', async () => {
    await show();
    api.mockImplementation(async (...sent) => {
      const answer = await server.answer(...sent);
      return sent[2] === 'PUT' && !sent[1].pins ? { ...answer, total: answer.total - 1, titles: answer.titles.filter(({ id }) => id !== 'plex:aout') } : answer;
    });
    press('Put Title aout back');
    await waitFor(() => expect(last()[2].pins).toEqual(['plex:a1', 'plex:a2', 'plex:aout']));
  });

  it('no read that began before a save is taken for what there is after it', async () => {
    await show();
    // The list as it was when it was asked for, a while later.
    api.mockImplementation(async (path, data, method) => {
      const answer = await server.answer(path, data, method);
      if (method === 'GET' && path.startsWith('api/v1/media/display-tabs')) await new Promise((resolve) => { setTimeout(resolve, 80); });
      return answer;
    });
    press('Move One down');
    await within(notice()).findByText('Moved One down');
    fireEvent.change(screen.getByLabelText('Rows'), { target: { value: '2' } });
    await within(notice()).findByText('Display A has two rows');
    fireEvent.change(screen.getByLabelText('Changes'), { target: { value: 'weekly' } });
    await within(notice()).findByText('Display A changes every Monday');
    expect(server.log.map(([, , { revision }]) => revision)).toEqual(['r1', 'r2', 'r3']);
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 200); }); });
    expect([within(notice()).queryByRole('alert'), screen.getByLabelText('Rows').value]).toEqual([null, '2']);
  });

  it('two changes at once are both saved, each on the one before', async () => {
    await show();
    press('Keep Title a4 at the front');
    press('Keep Title a5 at the front');
    await within(notice()).findByText('Title a5 stays at the front');
    expect(server.displays()[0].pins).toEqual(['a1', 'a2', 'a4', 'a5'].map((id) => `plex:${id}`));
  });

  it('somebody else changed it: said, shown, and tried again on theirs', async () => {
    await show();
    server.elsewhere((was) => ({ ...was, displays: was.displays.map((each) => (each.id === 'a' ? { ...each, pins: ['plex:a3'], titles: [each.titles[2], ...each.titles.filter((_, i) => i !== 2)] } : each)) }), [{ display: 'a', name: 'Display A', how: 'changed' }]);
    press('Keep Title a6 at the front');
    expect(await within(notice()).findByRole('alert')).toHaveTextContent('Somebody else changed this in the meantime: Display A has changed.');
    await waitFor(() => expect(titles().slice(0, 2)).toEqual(['Title a3', 'Title a6']));
    press('Try again');
    await within(notice()).findByText('Title a6 stays at the front');
    expect(server.displays()[0].pins).toEqual(['plex:a3', 'plex:a6']);
  });

  it('it was deleted by somebody else: there is only dropping it', async () => {
    await show();
    server.elsewhere((was) => ({ tabs: was.tabs.map((tab) => ({ ...tab, displays: tab.displays.filter((id) => id !== 'a') })), displays: was.displays.slice(1) }), [{ display: 'a', name: 'Display A', how: 'gone' }]);
    fireEvent.change(screen.getByLabelText('Rows'), { target: { value: '2' } });
    expect(await within(notice()).findByRole('alert')).toHaveTextContent('Display A is gone');
    expect(within(notice()).queryByRole('button', { name: 'Try again' })).toBeNull();
  });
});

describe('reading', () => {
  it('waits, and asks again while it is pending', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let times = 0;
    api.mockImplementation(async (...sent) => { times += 1; return times === 1 ? { date: '2026-01-05', pending: true, revision: null, tabs: [], displays: [] } : server.answer(...sent); });
    render(view('one'));
    await waitFor(() => expect(times).toBe(1));
    expect(document.querySelectorAll('.arrange-tab')).toHaveLength(7);
    // The pause begins when the answer has come, which on a busy machine is later than the asking.
    for (let i = 0; i < 20 && times === 1; i += 1) await act(() => vi.advanceTimersByTimeAsync(500));
    vi.useRealTimers();
    expect(times).toBeGreaterThan(1);
    await screen.findByRole('button', { name: /^One/ });
  });

  it('says who may not when it is refused: the list, and one display', async () => {
    api.mockRejectedValue(refused(403, {}));
    const { unmount } = render(view('one'));
    expect(await screen.findByText(/can’t see the tabs/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    unmount();
    resetApiResourceCache();
    api.mockImplementation((path, ...rest) => (path.includes('/settings') ? Promise.reject(refused(401, {})) : server.answer(path, ...rest)));
    render(view('one', 'a'));
    expect(await screen.findByText('Sign in to see Display A')).toBeInTheDocument();
  });

  it('says so when it cannot be read', async () => {
    api.mockRejectedValue(refused(409, { code: 'DISPLAYS_UNREADABLE', error: 'x' }));
    render(view('one'));
    expect(await screen.findByRole('button', { name: /again|retry/i })).toBeInTheDocument();
  });
});

describe('who may not arrange', () => {
  it('is told so in the words of every other refusal', () => {
    expect(whyNot({ status: 401 })).toBe('Sign in to change what is on display.');
    expect(whyNot({ status: 403 })).toBe('This browser can’t change what is on display.');
  });

  it('sees On display at the address of Arrange, without a control', async () => {
    may = false;
    api.mockImplementation(async (path) => { if (path.startsWith('api/v1/media/display-tabs')) throw refused(403, {}); return { date: '2026-01-05', pending: false, tab: 'one', tabs: [{ id: 'one', name: 'One' }], displays: [], mayArrange: false }; });
    render(view('one', 'a'));
    expect(await screen.findByTestId('displays-view')).toBeInTheDocument();
    expect([screen.queryByTestId('arrange-view'), screen.queryByRole('button', { name: 'Arrange' })]).toEqual([null, null]);
    expect(nav.replace).toHaveBeenCalledWith('displays', { tab: 'one' });
  });

  it('is shown no control while that is not known', () => {
    may = null;
    api.mockReturnValue(new Promise(() => {}));
    render(view('one'));
    expect(screen.queryAllByRole('button').map((button) => button.textContent)).toEqual(['On display']);
  });
});
