// The one destination list (header control, a Play control's ▾, a ▶'s
// right-click): ranked screens, top three then More, each row saying what a
// play there would do; another app's screen only under More; this browser
// always one press away; "Choose several screens…" for a one-off play.
import React, { useState } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, within } from '@testing-library/react';
import { MantineProvider, Button } from '@mantine/core';
import { CastTargetProvider } from "../cast/CastTargetProvider.jsx";
import { FleetContext } from "../fleet/FleetProvider.jsx";
import { habitsStore, resetHabitsStoreForTests } from "../habits/mediaHabits.js";
import { resolvePlayDestination } from "../habits/playDestination.js";
import mediaLog from "../logging/mediaLog.js";
import { statusIn } from "../fleet/fleetStatus.js";
import { DestinationMenu, destinationScreens, destinationConsequence as consequenceOf, currentRowId } from "./DestinationList.jsx";

vi.mock("../logging/mediaLog.js", () => {
  const stub = new Proxy({}, { get: (target, key) => (target[key] ??= vi.fn()) });
  return { default: stub, mediaLog: stub };
});

const screenDevice = (id, name, type = 'shield-tv', extra = {}) => ({ id, name, type, content_control: { provider: 'dayside-android' }, ...extra });
const office = screenDevice('office-tv', 'Office Screen', 'linux-pc');
const living = screenDevice('livingroom-tv', 'Living Room TV');
const bedroom = screenDevice('bedroom-tv', 'Bedroom TV');
const piano = screenDevice('piano-tablet', 'Piano Tablet', 'android-tablet', { appScreen: 'piano' });
const speaker = { id: 'speaker-red', name: 'Red Headset', type: 'speaker', fleet: true };
const tab = { id: 'browser:other', name: 'Kitchen browser', type: 'browser' };
const DEVICES = [living, office, bedroom, piano, speaker, tab];

function fakeStore(entries = {}) {
  return { getEntry: vi.fn((id) => entries[id] ?? null), subscribeDevice: vi.fn(() => () => {}) };
}

function fleetValue({ devices = DEVICES, store = fakeStore() } = {}) {
  return { devices, loading: false, error: null, refresh: vi.fn(), store, identity: { clientId: 'me', deviceId: 'browser:me' } };
}

function Harness({ item = null, checkedId = null, onPick = vi.fn(), onChooseSeveral = null }) {
  const [open, setOpen] = useState(false);
  return (
    <DestinationMenu
      opened={open}
      onOpenChange={setOpen}
      item={item}
      checkedId={checkedId}
      onPick={onPick}
      onChooseSeveral={onChooseSeveral}
      via={item ? 'play-control' : 'header'}
      target={<Button data-testid="open-list">open</Button>}
    />
  );
}

function tree(props = {}, fleet = fleetValue()) {
  return (
    <MantineProvider>
      <FleetContext.Provider value={fleet}>
        <CastTargetProvider><Harness {...props} /></CastTargetProvider>
      </FleetContext.Provider>
    </MantineProvider>
  );
}

const open = () => act(() => { fireEvent.click(screen.getByTestId('open-list')); });
const rowIds = () => within(screen.getByTestId('dest-list')).getAllByRole('menuitem').map((el) => el.getAttribute('data-testid'));

let fetchSpy;
beforeEach(() => {
  localStorage.clear();
  resetHabitsStoreForTests();
  vi.clearAllMocks();
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => Promise.resolve(new Response('{}')));
});
afterEach(() => fetchSpy.mockRestore());

describe('destinationScreens (pure)', () => {
  it('a film lists screens only: no speaker, no browser tab, not this browser', () => {
    const ids = destinationScreens({ devices: DEVICES, localId: 'browser:me' }).map((d) => d.id);
    expect(ids).toEqual(expect.arrayContaining(['office-tv', 'livingroom-tv', 'bedroom-tv', 'piano-tablet']));
    expect(ids).not.toContain('speaker-red');
    expect(ids).not.toContain('browser:other');
  });

  it('a song lists the speakers too', () => {
    const ids = destinationScreens({ devices: DEVICES, item: { id: 'plex:9', type: 'track' } }).map((d) => d.id);
    expect(ids).toContain('speaker-red');
  });

  it('the usual screen leads, then habit weight, then by name; an app screen is never preferred', () => {
    const weights = new Map([['livingroom-tv', 2]]);
    const ranked = destinationScreens({ devices: [living, office, bedroom, piano], usualIds: ['office-tv'], weights }).map((d) => d.id);
    expect(ranked.slice(0, 2)).toEqual(['office-tv', 'livingroom-tv']);
    expect(destinationScreens({ devices: [office, piano], usualIds: ['piano-tablet'] })[0].id).toBe('office-tv');
  });
});

describe('destinationConsequence (pure)', () => {
  const destinationConsequence = (told) => consequenceOf({ ...told, status: statusIn(null, told.device, told.entry) });
  it('says what a play would do there', () => {
    expect(destinationConsequence({ entry: { snapshot: { state: 'idle' } }, device: office }).text).toBe('On');
    expect(destinationConsequence({ entry: { offline: true }, device: office }).text).toBe('Off · will wake');
    expect(destinationConsequence({
      entry: { snapshot: { state: 'playing', currentItem: { title: 'Bluey', contentId: 'plex:1' } } }, device: office,
    }).text).toBe('Playing Bluey · will be replaced');
    expect(destinationConsequence({
      entry: { snapshot: { state: 'paused', currentItem: { title: 'Bluey', contentId: 'plex:1' } } }, device: office,
    }).text).toBe('Paused on Bluey · will be replaced');
    expect(destinationConsequence({
      entry: { snapshot: { state: 'playing', currentItem: { title: 'Bluey', contentId: 'plex:1' } } }, device: office, contentId: 'plex:1',
    }).text).toBe('Playing this · will start over');
  });

  it('a phone whose app is closed cannot take a one-off play', () => {
    const phone = { id: 'phone', type: 'phone', content_control: { provider: 'dayside-android' } };
    expect(destinationConsequence({ entry: null, device: phone, oneOff: true })).toMatchObject({ disabled: true });
    expect(destinationConsequence({ entry: null, device: phone, oneOff: false })).toMatchObject({ disabled: false });
  });
});

describe('currentRowId', () => {
  it('ticks the aim, this browser, or nothing when ▶ asks', () => {
    expect(currentRowId({ source: 'aim', targetIds: ['office-tv'] })).toBe('office-tv');
    expect(currentRowId({ source: 'learned', targetIds: ['office-tv'] })).toBe('office-tv');
    expect(currentRowId({ source: 'here', targetIds: [] })).toBe('local');
    expect(currentRowId({ source: 'ask', targetIds: [] })).toBeNull();
  });
});

describe('DestinationMenu', () => {
  it('top three screens, More, then this browser; another app\'s screen only under More', () => {
    render(tree());
    open();
    expect(rowIds()).toEqual([
      'dest-list-row-bedroom-tv', 'dest-list-row-livingroom-tv', 'dest-list-row-office-tv',
      'dest-list-more', 'dest-list-row-local',
    ]);
    act(() => { fireEvent.click(screen.getByTestId('dest-list-more')); });
    expect(screen.getByTestId('dest-list-row-piano-tablet')).toHaveAttribute('data-app-screen', 'piano');
    expect(mediaLog.listMoreExpanded).toHaveBeenCalledWith(expect.objectContaining({ surface: 'dest-list' }));
  });

  it('an app screen stays under More even when it is the only other one', () => {
    render(tree({}, fleetValue({ devices: [office, piano] })));
    open();
    expect(rowIds()).toEqual(['dest-list-row-office-tv', 'dest-list-more', 'dest-list-row-local']);
  });

  it('an app screen that is the current choice is shown on top, ticked', () => {
    render(tree({ checkedId: 'piano-tablet' }));
    open();
    expect(screen.getByTestId('dest-list-row-piano-tablet')).toHaveAttribute('aria-current', 'true');
  });

  it('each row says what a play there would do', () => {
    const store = fakeStore({
      'office-tv': { offline: true },
      'bedroom-tv': { snapshot: { state: 'playing', currentItem: { title: 'Bluey', contentId: 'plex:1' } } },
      'livingroom-tv': { snapshot: { state: 'idle' } },
    });
    render(tree({}, fleetValue({ store })));
    open();
    expect(screen.getByTestId('dest-list-status-office-tv')).toHaveTextContent('Off · will wake');
    expect(screen.getByTestId('dest-list-status-bedroom-tv')).toHaveTextContent('Playing Bluey · will be replaced');
    // The title is an element of its own, so a long one is cut without what follows it.
    expect(screen.getByText('Playing Bluey')).toHaveClass('media-dest-list-row-now');
    expect(screen.getByText('will be replaced')).toBeInTheDocument();
    expect(screen.getByTestId('dest-list-status-livingroom-tv')).toHaveTextContent('On');
  });

  it('says why the chosen device is passed over for this thing', () => {
    localStorage.setItem('media-app.cast-target', JSON.stringify({ mode: 'transfer', targetIds: ['speaker-red'] }));
    render(tree({ item: { id: 'plex:1', type: 'movie', title: 'Up' } }));
    open();
    expect(screen.getByTestId('dest-list-why')).toHaveTextContent(/can’t show video$/);
  });

  it('says once, however many do not report, that a play there still works', () => {
    render(tree({}, fleetValue({ store: fakeStore() })));
    open();
    expect(screen.getAllByText('Not reporting').length).toBeGreaterThan(1);
    expect(screen.getAllByText('You can still play on a device that is not reporting.')).toHaveLength(1);
  });

  it('says nothing of it when every device reports', () => {
    const idle = { snapshot: { state: 'idle' } };
    render(tree({}, fleetValue({ store: fakeStore({ 'office-tv': idle, 'bedroom-tv': idle, 'livingroom-tv': idle }) })));
    open();
    expect(screen.queryByTestId('dest-list-still')).toBeNull();
  });

  it('opening never wakes anything: no request, only reads of the fleet store', () => {
    const store = fakeStore();
    render(tree({}, fleetValue({ store })));
    open();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(Object.keys(store).sort()).toEqual(['getEntry', 'subscribeDevice']);
  });

  it('a pick hands back the screens and logs the change once', () => {
    const onPick = vi.fn();
    render(tree({ onPick, checkedId: 'local' }));
    open();
    act(() => { fireEvent.click(screen.getByTestId('dest-list-row-office-tv')); });
    expect(onPick).toHaveBeenCalledWith(['office-tv'], { rank: 3 });
    expect(mediaLog.destListPicked).toHaveBeenCalledTimes(1);
    expect(mediaLog.destListPicked).toHaveBeenCalledWith(expect.objectContaining({ from: 'local', to: 'office-tv', via: 'header', oneOff: false }));
    expect(screen.queryByTestId('dest-list')).toBeNull();
  });

  it('this page is always there by its own name, one press away', () => {
    const onPick = vi.fn();
    render(tree({ onPick, checkedId: 'office-tv' }));
    open();
    expect(screen.getByTestId('dest-list-row-local')).toHaveTextContent('This browserPlays here');
    act(() => { fireEvent.click(screen.getByTestId('dest-list-row-local')); });
    expect(onPick).toHaveBeenCalledWith([], expect.any(Object));
  });

  it('a one-off list offers "Choose several screens…" last, and it does not count as a change', () => {
    const onChooseSeveral = vi.fn();
    render(tree({ item: { id: 'plex:1', type: 'movie', title: 'Up' }, onChooseSeveral }));
    open();
    const rows = rowIds();
    expect(rows[rows.length - 1]).toBe('dest-list-several');
    act(() => { fireEvent.click(screen.getByTestId('dest-list-several')); });
    expect(onChooseSeveral).toHaveBeenCalled();
    expect(mediaLog.destListPicked).not.toHaveBeenCalled();
  });

  it('keyboard focus stays on the row it moved to when the fleet re-renders the list', () => {
    const { rerender } = render(tree({ checkedId: 'bedroom-tv' }));
    open();
    expect(document.activeElement).toBe(screen.getByTestId('dest-list-row-bedroom-tv'));
    const third = screen.getByTestId('dest-list-row-office-tv');
    act(() => { third.focus(); });
    // A fleet message: a new devices array and store, same screens.
    rerender(tree({ checkedId: 'bedroom-tv' }, fleetValue({ devices: [...DEVICES], store: fakeStore() })));
    expect(document.activeElement).toBe(screen.getByTestId('dest-list-row-office-tv'));
  });

  it('Esc closes without a change', () => {
    const onPick = vi.fn();
    render(tree({ onPick, checkedId: 'bedroom-tv' }));
    open();
    expect(document.activeElement).toBe(screen.getByTestId('dest-list-row-bedroom-tv'));
    act(() => { fireEvent.keyDown(document.activeElement, { key: 'Escape' }); });
    expect(screen.queryByTestId('dest-list')).toBeNull();
    expect(onPick).not.toHaveBeenCalled();
  });
});

describe('app screens never become the destination without a pick', () => {
  it('a habit on an app screen is not followed', () => {
    habitsStore().recordScreen('video', ['piano-tablet']);
    const d = resolvePlayDestination({ learnedIds: ['piano-tablet'], devices: [piano, office], kind: 'video' });
    expect(d.source).toBe('ask');
    expect(resolvePlayDestination({ learnedIds: ['office-tv'], devices: [piano, office], kind: 'video' }).source).toBe('learned');
  });

  it('devices not known yet hold their place, and a list that could not be read says so; this device is there either way', () => {
    const { unmount } = render(tree({}, { ...fleetValue({ devices: [] }), loading: true }));
    open();
    expect(screen.getByTestId('dest-list').querySelectorAll('.ds-slot--loading .media-dest-list-row')).toHaveLength(3);
    expect(screen.getByTestId('dest-list-row-local')).toBeInTheDocument();
    unmount();
    const failed = { ...fleetValue({ devices: [] }), error: new Error('down') };
    render(tree({}, failed));
    open();
    expect(screen.getByRole('alert')).toHaveTextContent('Couldn’t load the devices');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(failed.refresh).toHaveBeenCalledTimes(1);
  });

  it.each([[401, 'Sign in to see the devices', 'Sign in'], [403, 'This account can’t see the devices', null]])('devices refused with %i say so and have no Retry', (status, words, action) => {
    render(tree({}, { ...fleetValue({ devices: [] }), error: Object.assign(new Error('refused'), { status }) }));
    open();
    expect(screen.getByRole('alert')).toHaveTextContent(words + (action ?? ''));
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  });

  it('a list of devices that never answers says so, and Retry starts the wait again', () => {
    const hung = { ...fleetValue({ devices: [] }), loading: true, unread: { list: true, names: false }, retryList: vi.fn() };
    render(tree({}, hung));
    open();
    expect(screen.getByRole('alert')).toHaveTextContent('Couldn’t load the devices');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(hung.retryList).toHaveBeenCalledTimes(1);
  });
});
