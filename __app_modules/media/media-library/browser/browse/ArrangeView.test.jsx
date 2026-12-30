// Arrange: the tabs and what stands on them. Every change is saved at once, can be undone, and is never shown as saved when it is not.
import React from 'react';
import { MantineProvider } from '@mantine/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const api = vi.hoisted(() => vi.fn());
const nav = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), pop: vi.fn(), goToArea: vi.fn(), nameEntry: vi.fn(), backDestination: 'On display' }));
const compact = vi.hoisted(() => ({ is: false }));
vi.mock('../../../../../frontend/src/lib/api.mjs', async (original) => ({ ...(await original()), DaysideAPI: api }));
vi.mock('../shell/NavProvider.jsx', () => ({ useNav: () => nav }));
vi.mock('@/lib/ui/useCompactViewport.js', () => ({ useCompactViewport: () => compact.is }));

import { resetApiResourceCache } from '../../../../../frontend/src/lib/hooks/useApiResource.js';
import { DisplaysContext } from './DisplaysProvider.jsx';
import { displaysVisit } from './displaysMemory.js';
import { arrangeServer, refused } from './arrangeServer.fixture.mjs';
import { ArrangeView } from './ArrangeView.jsx';

let server;
let visits = 0;
let visit;
const view = (tab) => <MantineProvider><DisplaysContext.Provider value={{ shown: true, visit }}><ArrangeView tab={tab} /></DisplaysContext.Provider></MantineProvider>;
async function arrange(tab = 'one') {
  const page = render(view(tab));
  nav.replace.mockImplementation((_, { tab: next }) => page.rerender(view(next)));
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
  compact.is = false;
  server = arrangeServer();
  api.mockImplementation(server.answer);
  visit = displaysVisit('ada', `t${visits += 1}`);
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
    press('Undo');
    await within(notice()).findByText('Undone');
    expect(heads()[0]).toMatch(/^One/);
    expect(server.log.at(-1)).toEqual(['POST', 'display-tabs/undo', { revision: 'r2' }]);
    expect(within(notice()).queryByRole('button', { name: 'Undo' })).toBeNull();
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

  it('is shown always, on certain dates or not at all', async () => {
    await arrange();
    const shown = () => screen.getByLabelText('Shown');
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
    press('Undo');
    await within(notice()).findByText('Undone');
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

  it('has grips on a computer only', async () => {
    const page = await arrange();
    expect(screen.getAllByRole('button', { name: /^Drag/ })).toHaveLength(7);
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
    fireEvent.change(screen.getByLabelText(label), { target: { value: 'Five' } });
    press(action);
    await within(notice()).findByRole('alert');
    press('Try again');
    await waitFor(() => expect(screen.getByText('Changes save as you go')).toBeInTheDocument());
    expect([...server.tabs(), ...server.displays()].filter(({ name }) => name === 'Five')).toHaveLength(1);
    expect(screen.getAllByText('Five')).toHaveLength(1);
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
    press('Undo');
    expect(await within(notice()).findByRole('alert')).toHaveTextContent('Not undone: Moved One down. It is too late to undo it.');
    press('Leave it');
    expect(within(notice()).queryByRole('alert')).toBeNull();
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
    await act(async () => vi.advanceTimersByTime(1500));
    vi.useRealTimers();
    await screen.findByRole('button', { name: /^One/ });
  });

  it('says so when it cannot be read', async () => {
    api.mockRejectedValue(refused(409, { code: 'DISPLAYS_UNREADABLE', error: 'x' }));
    render(view('one'));
    expect(await screen.findByRole('button', { name: /again|retry/i })).toBeInTheDocument();
  });
});
