// RQ-HOUSE-08 (HOUSE.6a): add a screen with a name and room, name/room any
// screen, merge a duplicate (confirm, then Undo/Unmerge), retire after the
// routines are shown, "Not seen lately", restore.
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { DispatchContext } from "../cast/DispatchProvider.jsx";

const ctx = vi.hoisted(() => ({ registry: null }));
const api = vi.hoisted(() => ({}));
vi.mock("../fleet/useFleetContext.js", () => ({ useFleetContext: () => ({ registry: ctx.registry, devices: [] }) }));
vi.mock("./houseApi.js", async (orig) => ({ ...(await orig()), houseApi: api }));

import { ScreenAdminView } from "./ScreenAdminView.jsx";
import { READ_WAIT_MS } from "../fleet/useConnection.js";

const recordLocal = vi.fn();
// A screen's actions sit under its row: open the row first.
const open = (id) => fireEvent.click(screen.getByTestId(`screen-admin-open-${id}`));
const wrap = () => render(
  <MantineProvider>
    <DispatchContext.Provider value={{ recordLocal }}><ScreenAdminView /></DispatchContext.Provider>
  </MantineProvider>,
);

afterEach(() => { vi.useRealTimers(); });

beforeEach(() => {
  vi.clearAllMocks();
  // The days listed below are read against today: a day of an earlier year is written with its year.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-08-10T12:00:00'));
  const screens = [
    { id: 'fleet:livingroom-tv', kind: 'screen', name: 'Den TV', wasName: 'Living Room TV', room: 'Den', online: true, lastSeen: new Date().toISOString(), aliases: [] },
    { id: 'browser:new', kind: 'browser', name: 'Kitchen tablet (aaaa1111)', room: null, lastSeen: new Date().toISOString(), aliases: [] },
    { id: 'browser:old', kind: 'browser', name: 'Kitchen tablet', room: 'Kitchen', lastSeen: new Date().toISOString(), aliases: [] },
  ];
  const byId = new Map(screens.map((s) => [s.id, s]));
  ctx.registry = {
    loaded: true, known: true, available: true, error: null, screens,
    notSeenLately: [{ id: 'browser:gone', kind: 'browser', name: 'Old phone', lastSeen: '2026-08-01T00:00:00.000Z', aliases: [] }],
    retired: [{ id: 'screen:attic', kind: 'added', name: 'Attic TV' }],
    byId, refresh: vi.fn(async () => {}),
  };
  Object.assign(api, {
    addScreen: vi.fn(async ({ name, room }) => ({ screen: { id: 'screen:den', name, room } })),
    renameScreen: vi.fn(async (id, { name }) => ({ screen: { id, name }, routines: [] })),
    setScreenRoom: vi.fn(async (id, room) => ({ screen: { id, room } })),
    mergeScreen: vi.fn(async () => ({ screen: {}, movedSpots: 1 })),
    unmergeScreen: vi.fn(async () => ({ screen: { name: 'Kitchen tablet (aaaa1111)' } })),
    screenRoutines: vi.fn(async (id) => ({ items: id === 'fleet:livingroom-tv' ? [{ id: 'automation:k1', name: 'Kitchen Button 1' }] : [] })),
    retireScreen: vi.fn(async () => ({ screen: {}, routines: [] })),
    restoreScreen: vi.fn(async (id) => ({ screen: { id, name: 'Attic TV' } })),
    setRoomNeighbours: vi.fn(async (room, neighbours) => ({ roomAdjacency: { [room]: neighbours } })),
  });
  ctx.registry.setRoomNeighbours = api.setRoomNeighbours;
});

describe('ScreenAdminView room neighbours (PLACE.4a/AC6)', () => {
  it('shows each room with its neighbours and saves a mutual link from the checkboxes', async () => {
    ctx.registry.roomAdjacency = { Kitchen: ['Den'] };
    wrap();
    expect(screen.getByTestId('screen-admin-room-near-den')).toHaveTextContent('Next to Kitchen');
    fireEvent.click(screen.getByTestId('screen-admin-room-edit-den'));
    const kitchen = within(await screen.findByTestId('room-neighbours-dialog')).getByRole('checkbox', { name: 'Kitchen' });
    expect(kitchen).toBeChecked();
    fireEvent.click(kitchen);
    fireEvent.click(screen.getByTestId('room-neighbours-save'));
    await waitFor(() => expect(api.setRoomNeighbours).toHaveBeenCalledWith('Den', []));
  });

  it('preserves a linked room with no current screen when adding another neighbour', async () => {
    ctx.registry.roomAdjacency = { Den: ['Hall'] };
    wrap();
    fireEvent.click(screen.getByTestId('screen-admin-room-edit-den'));
    const dialog = within(await screen.findByTestId('room-neighbours-dialog'));
    expect(dialog.getByRole('checkbox', { name: 'Hall' })).toBeChecked();
    fireEvent.click(dialog.getByRole('checkbox', { name: 'Kitchen' }));
    fireEvent.click(screen.getByTestId('room-neighbours-save'));
    await waitFor(() => expect(api.setRoomNeighbours).toHaveBeenCalledWith('Den', ['Hall', 'Kitchen']));
  });

  it('is hidden while the household has fewer than two rooms', () => {
    ctx.registry.screens = ctx.registry.screens.map((s) => ({ ...s, room: 'Den' }));
    wrap();
    expect(screen.queryByTestId('screen-admin-rooms')).toBeNull();
  });
});

describe('ScreenAdminView', () => {
  it('lists every screen with room and old name, folds silent ones and retired ones away', () => {
    wrap();
    expect(screen.getByTestId('screen-admin-item-fleet:livingroom-tv')).toHaveTextContent('Den TV(was Living Room TV)DenOn');
    expect(screen.getByTestId('screen-admin-not-seen')).toHaveTextContent('Not seen lately (1)');
    expect(screen.getByTestId('screen-admin-retired')).toHaveTextContent('Attic TV');
    // A configured screen cannot be merged away.
    open('fleet:livingroom-tv');
    expect(screen.getByTestId('screen-admin-rename-fleet:livingroom-tv')).toBeInTheDocument();
    expect(screen.queryByTestId('screen-admin-merge-fleet:livingroom-tv')).toBeNull();
  });

  it('speaks of devices and Remove, as its line in the gear does', () => {
    wrap();
    open('fleet:livingroom-tv');
    expect(screen.getByRole('button', { name: 'Remove', exact: true })).toBeInTheDocument();
    expect(screen.getByTestId('screen-admin-view').textContent).not.toMatch(/screen|retire/i);
  });

  it('adds a screen with a name and a room', async () => {
    wrap();
    fireEvent.change(screen.getByTestId('screen-admin-add-name'), { target: { value: 'Den speaker' } });
    fireEvent.change(screen.getByTestId('screen-admin-add-room'), { target: { value: 'Den' } });
    fireEvent.click(screen.getByTestId('screen-admin-add-save'));
    await waitFor(() => expect(api.addScreen).toHaveBeenCalledWith({ name: 'Den speaker', room: 'Den' }));
    expect(ctx.registry.refresh).toHaveBeenCalled();
    expect(recordLocal).toHaveBeenCalledWith(expect.objectContaining({ kind: 'screenAdded', command: { copy: { primary: 'Added Den speaker', secondary: 'Den' } } }));
  });

  it('sets a screen\'s name and room', async () => {
    wrap();
    open('browser:new');
    fireEvent.click(screen.getByTestId('screen-admin-rename-browser:new'));
    fireEvent.change(await screen.findByTestId('screen-admin-rename-name'), { target: { value: 'Pantry tablet' } });
    fireEvent.change(screen.getByTestId('screen-admin-rename-room'), { target: { value: 'Pantry' } });
    fireEvent.click(screen.getByTestId('screen-admin-rename-save'));
    await waitFor(() => expect(api.renameScreen).toHaveBeenCalledWith('browser:new', { name: 'Pantry tablet', confirm: undefined, onCollision: undefined }));
    await waitFor(() => expect(api.setScreenRoom).toHaveBeenCalledWith('browser:new', 'Pantry'));
  });

  it('refreshes a committed rename when the subsequent room update fails', async () => {
    api.setScreenRoom.mockRejectedValueOnce(new Error('Room unavailable'));
    wrap();
    open('browser:new');
    fireEvent.click(screen.getByTestId('screen-admin-rename-browser:new'));
    fireEvent.change(await screen.findByTestId('screen-admin-rename-name'), { target: { value: 'Pantry tablet' } });
    fireEvent.change(screen.getByTestId('screen-admin-rename-room'), { target: { value: 'Pantry' } });
    fireEvent.click(screen.getByTestId('screen-admin-rename-save'));
    expect(await screen.findByText(/Room unavailable/)).toBeInTheDocument();
    expect(ctx.registry.refresh).toHaveBeenCalledTimes(1);
  });

  it('holds the shape of the list until it is known, and a list that could not be read is not an empty one', () => {
    ctx.registry = { ...ctx.registry, screens: [], loaded: false, known: false };
    const { container, unmount } = wrap();
    expect(container.querySelectorAll('.screens-main .screens-row')).toHaveLength(8);
    expect(screen.queryByTestId('screen-admin-count')).toBeNull();
    unmount();
    ctx.registry = { ...ctx.registry, loaded: true, error: new Error('down') };
    wrap();
    expect(screen.getByRole('alert')).toHaveTextContent('Couldn’t load the list of devices');
    expect(screen.queryByTestId('screen-admin-count')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(ctx.registry.refresh).toHaveBeenCalledTimes(1);
  });

  it.each([[401, 'Sign in to see the list of devices', 'Sign in'], [403, 'This browser can’t see the list of devices', null]])('a list refused with %i says so and has no Retry', (status, words, action) => {
    ctx.registry = { ...ctx.registry, screens: [], known: false, error: Object.assign(new Error('refused'), { status }) };
    wrap();
    expect(screen.getByRole('alert')).toHaveTextContent(words + (action ?? ''));
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  });

  it.each([[401, 'Sign in to change the devices'], [403, 'This browser can’t change the devices']])('an action refused with %i says so in the house\'s words', async (status, words) => {
    api.screenRoutines.mockRejectedValue(Object.assign(new Error('Insufficient permissions'), { status }));
    wrap();
    open('fleet:livingroom-tv');
    fireEvent.click(screen.getByTestId('screen-admin-retire-fleet:livingroom-tv'));
    expect(await screen.findByRole('alert')).toHaveTextContent(words);
    expect(screen.queryByText('Insufficient permissions')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Retry routines' })).toBeNull();
  });

  it('keeps the list when a refresh fails, and says so', () => {
    ctx.registry = { ...ctx.registry, error: new Error('down') };
    wrap();
    expect(screen.getByTestId('screen-admin-error')).toHaveTextContent('Couldn’t refresh the list of devices');
    expect(screen.getByTestId('screen-admin-count')).toBeInTheDocument();
  });

  it('retires only after showing the routines that point at the screen', async () => {
    wrap();
    open('fleet:livingroom-tv');
    fireEvent.click(screen.getByTestId('screen-admin-retire-fleet:livingroom-tv'));
    const routines = await screen.findByTestId('screen-admin-retire-routines');
    expect(routines).toHaveTextContent('Kitchen Button 1');
    expect(api.retireScreen).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Remove', exact: true }));
    await waitFor(() => expect(api.retireScreen).toHaveBeenCalledWith('fleet:livingroom-tv', { confirm: true }));
  });

  it('blocks retirement after a routine lookup failure until retry shows the affected routines', async () => {
    api.screenRoutines.mockRejectedValueOnce(new Error('Routine lookup unavailable'));
    wrap();
    open('fleet:livingroom-tv');
    fireEvent.click(screen.getByTestId('screen-admin-retire-fleet:livingroom-tv'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Routine lookup unavailable');
    expect(screen.getByRole('button', { name: 'Remove', exact: true })).toBeDisabled();
    expect(api.retireScreen).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Retry routines' }));
    expect(await screen.findByTestId('screen-admin-retire-routines')).toHaveTextContent('Kitchen Button 1');
    fireEvent.click(screen.getByRole('button', { name: 'Remove', exact: true }));
    await waitFor(() => expect(api.retireScreen).toHaveBeenCalledTimes(1));
  });

  it('allows retirement after a successful routine lookup finds none', async () => {
    api.screenRoutines.mockResolvedValueOnce({ items: [] });
    wrap();
    open('fleet:livingroom-tv');
    fireEvent.click(screen.getByTestId('screen-admin-retire-fleet:livingroom-tv'));
    expect(await screen.findByText('No routines point at it.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Remove', exact: true }));
    await waitFor(() => expect(api.retireScreen).toHaveBeenCalledTimes(1));
  });

  it('the remove dialog holds a line while the routines are read, and cannot be confirmed yet', async () => {
    let answer;
    api.screenRoutines.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    wrap();
    open('fleet:livingroom-tv');
    fireEvent.click(screen.getByTestId('screen-admin-retire-fleet:livingroom-tv'));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.querySelectorAll('.ds-skeleton-line')).toHaveLength(1);
    expect(within(dialog).getByRole('button', { name: 'Checking routines…' })).toBeDisabled();
    answer({ items: [] });
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Remove' })).toBeEnabled());
    expect(dialog.querySelector('.ds-skeleton-line')).toBeNull();
  });

  it('the merge dialog holds a line while the routines of both devices are read', async () => {
    let answer;
    api.screenRoutines.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    wrap();
    open('browser:new');
    fireEvent.click(screen.getByTestId('screen-admin-merge-browser:new'));
    const dialog = await screen.findByTestId('screen-admin-merge-dialog');
    expect(dialog.querySelector('.ds-skeleton-line')).toBeNull();
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Kitchen tablet · Kitchen' }));
    expect(dialog.querySelectorAll('.ds-skeleton-line')).toHaveLength(1);
    const merge = screen.getByRole('button', { name: 'Checking routines…' });
    expect(merge).toBeDisabled();
    fireEvent.click(merge);
    expect(api.mergeScreen).not.toHaveBeenCalled();
    answer({ items: [] });
    await waitFor(() => expect(dialog.querySelector('.ds-skeleton-line')).toBeNull());
    expect(screen.getByRole('button', { name: 'Merge', exact: true })).toBeEnabled();
  });

  it('routines that could not be read for a merge are named, and Retry reads them again', async () => {
    api.screenRoutines.mockRejectedValueOnce(new Error('down'));
    wrap();
    open('browser:new');
    fireEvent.click(screen.getByTestId('screen-admin-merge-browser:new'));
    const dialog = await screen.findByTestId('screen-admin-merge-dialog');
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Kitchen tablet · Kitchen' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Could not load routines for Kitchen tablet (aaaa1111).');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Retry routines' }));
    expect(dialog.querySelectorAll('.ds-skeleton-line')).toHaveLength(1);
    await waitFor(() => expect(dialog.querySelector('.ds-skeleton-line')).toBeNull());
    expect(within(dialog).queryByRole('alert')).toBeNull();
  });

  it('routines that never answer end the wait of either dialog', async () => {
    vi.useFakeTimers();
    try {
      api.screenRoutines.mockImplementation(() => new Promise(() => {}));
      wrap();
      open('fleet:livingroom-tv');
      fireEvent.click(screen.getByTestId('screen-admin-retire-fleet:livingroom-tv'));
      await act(async () => { vi.advanceTimersByTime(READ_WAIT_MS); });
      expect(screen.getByRole('alert')).toHaveTextContent('Home did not answer.');
      expect(screen.getByRole('button', { name: 'Remove', exact: true })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Retry routines' })).toBeEnabled();
    } finally { vi.useRealTimers(); }
  });

  it('a list of devices that failed shows its loading shape again on Retry', () => {
    ctx.registry = { ...ctx.registry, known: false, screens: [], notSeenLately: [], retired: [], error: new Error('down'), reading: false, refresh: vi.fn() };
    const view = wrap();
    expect(within(screen.getByTestId('screen-admin-list')).getByRole('alert')).toHaveTextContent('Couldn’t load the list of devices');
    expect(document.querySelector('.screens-count .ds-skeleton-line')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(ctx.registry.refresh).toHaveBeenCalledTimes(1);
    ctx.registry = { ...ctx.registry, reading: true };
    view.unmount();
    wrap();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByTestId('screen-admin-list').querySelector('.ds-slot--loading')).not.toBeNull();
  });

  it('merges a duplicate into its earlier self after confirmation, with Undo on the outcome', async () => {
    wrap();
    open('browser:new');
    fireEvent.click(screen.getByTestId('screen-admin-merge-browser:new'));
    const dialog = await screen.findByTestId('screen-admin-merge-dialog');
    expect(screen.getByRole('button', { name: 'Merge', exact: true })).toBeDisabled();
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Kitchen tablet · Kitchen' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Merge', exact: true }));
    await waitFor(() => expect(api.mergeScreen).toHaveBeenCalledWith('browser:new', { into: 'browser:old', confirm: true }));
    const outcome = recordLocal.mock.calls.find(([r]) => r.kind === 'screenMerged')[0];
    expect(outcome.command.copy.primary).toBe('Merged Kitchen tablet (aaaa1111) into Kitchen tablet');
    await outcome.undo.run();
    expect(api.unmergeScreen).toHaveBeenCalledWith('browser:new');
  });

  it('shows merged duplicates by name after a reload, and folds unnamed browsers away', () => {
    ctx.registry.screens[1] = { ...ctx.registry.screens[1], aliases: ['browser:gone2'], aliasNames: { 'browser:gone2': 'Pantry tablet' } };
    ctx.registry.unnamed = [{ id: 'browser:ghost', kind: 'browser', name: 'Browser ghost123', aliases: [] }];
    wrap();
    open('browser:new');
    expect(screen.getByTestId('screen-admin-aliases-browser:new')).toHaveTextContent('Includes Pantry tablet');
    expect(screen.getByTestId('screen-admin-unnamed')).toHaveTextContent('Unnamed browsers (1)');
    expect(screen.getByTestId('screen-admin-list')).not.toHaveTextContent('ghost123');
  });

  it('says a day once in a fold and gathers the unnamed browsers of one day into a line that opens', () => {
    ctx.registry.notSeenLately = [
      { id: 'browser:a1', kind: 'browser', name: 'Browser a1a1a1a1', lastSeen: '2026-08-03T10:00:00.000Z', aliases: [] },
      { id: 'browser:a2', kind: 'browser', name: 'Browser a2a2a2a2', lastSeen: '2026-08-03T09:00:00.000Z', aliases: [] },
      { id: 'browser:named', kind: 'browser', name: 'Old phone', lastSeen: '2026-08-03T08:00:00.000Z', aliases: [] },
      { id: 'browser:b1', kind: 'browser', name: 'Browser b1b1b1b1', lastSeen: '2026-08-01T08:00:00.000Z', aliases: [] },
    ];
    wrap();
    const fold = screen.getByTestId('screen-admin-not-seen');
    expect(fold).toHaveTextContent('Not seen lately (4)');
    expect(fold).toHaveTextContent('2 unnamed browsers');
    // The two share a line; the named screen and the lone browser keep their own, each still openable.
    expect(within(fold).getAllByText('Aug 3')).toHaveLength(1);
    expect(within(fold).getByTestId('screen-admin-item-browser:named')).toHaveTextContent('Old phone');
    expect(within(fold).getByTestId('screen-admin-item-browser:b1')).toHaveTextContent('Aug 1Browser b1b1b1b1');
    fireEvent.click(within(fold).getByTestId('screen-admin-open-browser:a2'));
    expect(within(fold).getByTestId('screen-admin-retire-browser:a2')).toBeInTheDocument();
  });

  it('an opened fold shows named screens and the three newest days of unnamed browsers; the rest are one line that opens', () => {
    const browser = (n, day) => ({ id: `browser:d${day}n${n}`, kind: 'browser', name: `Browser d${day}0000${n}`, lastSeen: `2026-08-${String(day).padStart(2, '0')}T10:0${n}:00.000Z`, aliases: [] });
    ctx.registry.notSeenLately = [
      ...[9, 8, 7, 6, 5, 4].flatMap((day) => [browser(1, day), browser(2, day)]),
      { id: 'browser:named', kind: 'browser', name: 'Old phone', lastSeen: '2026-08-02T08:00:00.000Z', aliases: [] },
    ];
    wrap();
    const fold = screen.getByTestId('screen-admin-not-seen');
    const earlier = within(fold).getByTestId('screen-admin-not-seen-earlier');
    const days = (el) => [...el.querySelectorAll('.screens-day')].map((d) => d.textContent).filter(Boolean);
    // Three days of browsers and the named screen, although it is the oldest line; then what is older, in one line.
    expect(days(fold).filter((d) => !days(earlier).includes(d))).toEqual(['Aug 9', 'Aug 8', 'Aug 7', 'Aug 2']);
    expect(within(fold).getByTestId('screen-admin-item-browser:named')).toHaveTextContent('Old phone');
    expect(earlier.querySelector('summary')).toHaveTextContent('Earlier6 unnamed browsers, back to Aug 4');
    expect(days(earlier)).toEqual(['Earlier', 'Aug 6', 'Aug 5', 'Aug 4']);
    expect(within(earlier).getByTestId('screen-admin-open-browser:d4n2')).toBeInTheDocument();
  });
  it('a fold with one older line shows it rather than a line that hides it', () => {
    const browser = (n, day) => ({ id: `browser:d${day}n${n}`, kind: 'browser', name: `Browser d${day}0000${n}`, lastSeen: `2026-08-${String(day).padStart(2, '0')}T10:0${n}:00.000Z`, aliases: [] });
    ctx.registry.notSeenLately = [9, 8, 7, 6].flatMap((day) => [browser(1, day), browser(2, day)]);
    wrap();
    const fold = screen.getByTestId('screen-admin-not-seen');
    expect(within(fold).queryByTestId('screen-admin-not-seen-earlier')).not.toBeInTheDocument();
    expect([...fold.querySelectorAll('.screens-day')].map((d) => d.textContent).filter(Boolean)).toEqual(['Aug 9', 'Aug 8', 'Aug 7', 'Aug 6']);
  });

  it('admits one Unmerge request per alias and allows an explicit retry after refusal', async () => {
    const firstRequest = Promise.withResolvers();
    ctx.registry.screens[1] = {
      ...ctx.registry.screens[1],
      aliases: ['browser:gone2', 'browser:gone3'],
      aliasNames: { 'browser:gone2': 'Pantry tablet', 'browser:gone3': 'Old tablet' },
    };
    api.unmergeScreen.mockImplementationOnce(() => firstRequest.promise);
    wrap();
    open('browser:new');
    const first = screen.getByTestId('screen-admin-unmerge-browser:gone2');
    const other = screen.getByTestId('screen-admin-unmerge-browser:gone3');
    fireEvent.click(first);
    fireEvent.click(first);
    expect(api.unmergeScreen).toHaveBeenCalledTimes(1);
    expect(api.unmergeScreen).toHaveBeenCalledWith('browser:gone2');
    expect(first).toBeDisabled();
    expect(other).toBeEnabled();

    await act(async () => firstRequest.reject(new Error('retry refused')));
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't unmerge: retry refused");
    expect(first).toBeEnabled();
    fireEvent.click(first);
    await waitFor(() => expect(api.unmergeScreen).toHaveBeenCalledTimes(2));
    expect(api.unmergeScreen).toHaveBeenLastCalledWith('browser:gone2');
  });

  it('restores a retired screen', async () => {
    wrap();
    fireEvent.click(screen.getByTestId('screen-admin-restore-screen:attic'));
    await waitFor(() => expect(api.restoreScreen).toHaveBeenCalledWith('screen:attic'));
  });

  it('admits one Restore request per screen and allows an explicit retry after refusal', async () => {
    const firstRequest = Promise.withResolvers();
    ctx.registry.retired.push({ id: 'screen:basement', kind: 'added', name: 'Basement TV' });
    api.restoreScreen.mockImplementationOnce(() => firstRequest.promise);
    wrap();
    const first = screen.getByTestId('screen-admin-restore-screen:attic');
    const other = screen.getByTestId('screen-admin-restore-screen:basement');
    fireEvent.click(first);
    fireEvent.click(first);
    expect(api.restoreScreen).toHaveBeenCalledTimes(1);
    expect(api.restoreScreen).toHaveBeenCalledWith('screen:attic');
    expect(first).toBeDisabled();
    expect(other).toBeEnabled();

    await act(async () => firstRequest.reject(new Error('restore refused')));
    expect(await screen.findByRole('alert')).toHaveTextContent('restore refused');
    expect(first).toBeEnabled();
    fireEvent.click(first);
    await waitFor(() => expect(api.restoreScreen).toHaveBeenCalledTimes(2));
    expect(api.restoreScreen).toHaveBeenLastCalledWith('screen:attic');
  });
});
