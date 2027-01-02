// Today (media-app.md "The start page, section by section"): Up next (its first item leads
// with the page's one filled button), Usual for today, Something for now. A section with
// nothing in it is absent; what is on now is the Devices page's to say. With nothing at all
// the page leads to the Catalog.
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, renderHook, screen, within, fireEvent, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';

const apiMock = vi.fn();
const startedByMock = vi.fn();
vi.mock("../../../../../frontend/src/lib/api.mjs", () => ({ normalizeImageUrl: (url) => url,
  DaysideAPI: (...args) => apiMock(...args),
  DaysideMediaPath: (p) => p,
  daysideApiResponse: async (path) => {
    const body = startedByMock(path);
    return { ok: true, status: 200, json: async () => body };
  },
}));
vi.mock("../../../../../frontend/src/lib/deviceIdentity.js", () => ({ getDeviceId: () => 'browser:me' }));
vi.mock("../controller/useSessionController.js", () => ({
  useSessionController: () => ({ controller: {}, snapshot: null, transport: {}, queue: { playNow: vi.fn() } }),
}));
vi.mock("../controller/usePlaybackPosition.js", () => ({ usePlaybackPosition: () => ({ seconds: 0 }) }));
const dispatch = vi.fn(); const dispatchLeafVerb = vi.fn(); const playContainerAsQueue = vi.fn(); const addContainerToQueue = vi.fn();
vi.mock("../search/useContentDispatch.js", () => ({
  useContentDispatch: () => ({ dispatch, dispatchLeafVerb, playContainerAsQueue, addContainerToQueue }),
}));
const push = vi.fn(); const goToArea = vi.fn();
vi.mock("../shell/NavProvider.jsx", () => ({ useNav: () => ({ push, goToArea }) }));
vi.mock("../logging/mediaLog.js", () => {
  const stub = new Proxy({}, { get: (t, k) => (t[k] ??= vi.fn()) });
  return { default: stub, mediaLog: stub };
});

import { TodayView, SECTION_ORDER, SECTION_LIMIT } from "./TodayView.jsx";
import { tileMeta, tileContext, tileWhen } from "../browse/useHomeTiles.jsx";
import { FavouritesView } from "../catalog/FavouritesView.jsx";
import mediaLog from "../logging/mediaLog.js";
import { createFleetStore } from "../fleet/fleetStore.js";
import { FleetContext } from "../fleet/FleetProvider.jsx";
import { CastTargetContext } from "../cast/CastTargetProvider.jsx";
import { DispatchContext } from "../cast/DispatchProvider.jsx";
import { SearchLauncherContext } from "../shell/SearchLauncherContext.js";
import { invalidateApiResources, resetApiResourceCache, useApiResource } from "../../../../../frontend/src/lib/hooks/useApiResource.js";
import { setToken } from '../../../../../frontend/src/lib/auth.js';
import { HOUSEHOLD_PATHS } from '../household/householdApi.js';
import { habitsStore as seedHabits } from "../habits/mediaHabits.js";

// These tests describe a browser that has chosen to watch here: with nothing
// chosen, a film's ▶ asks where (Play on…) instead — see habits/playDestination.js.
beforeEach(() => { seedHabits().recordScreen('video', []); });

const SCREENS = { available: true, screens: [
  { id: 'fleet:livingroom-tv', screenId: 'livingroom-tv', name: 'Living Room TV', aliases: [] },
  { id: 'fleet:piano-tablet', screenId: 'piano-tablet', name: 'Piano Tablet', aliases: [] },
  { id: 'fleet:kitchen-speaker', screenId: 'kitchen-speaker', name: 'Kitchen speaker', aliases: [] },
  { id: 'browser:kid', name: "Kid's tablet", aliases: [] },
] };
const DEVICES = [
  { id: 'livingroom-tv', name: 'Living Room TV' },
  { id: 'piano-tablet', name: 'Piano Tablet', appScreen: 'piano' },
  { id: 'kitchen-speaker', name: 'Kitchen speaker' },
];

const SUGGESTIONS = 'api/v1/media/suggestions?deviceId=browser%3Ame';
const CARRY = HOUSEHOLD_PATHS.carryOn;
const PICKS = 'api/v1/media/picks';
const CONFIG = 'api/v1/media/config';

const SCOPES = [
  { label: 'All', key: 'all', params: 'take=50' },
  { label: 'Video', key: 'video', icon: 'video', params: 'source=plex&mediaType=video', children: [
    { label: 'Movies', key: 'video-movies', params: 'source=plex&plex.libraryId=6,12' },
  ] },
  { label: 'Music', key: 'music', icon: 'music', params: 'source=plex&plex.libraryId=5', children: [
    { label: 'Music', key: 'music-library', params: 'source=plex&plex.libraryId=5' },
  ] },
];

function routes(overrides = {}) {
  const data = {
    [SUGGESTIONS]: { deviceId: 'browser:me', generatedAt: 'g1', empty: false, rows: [
      { id: 'favourites', title: 'Favourites', items: [
        { id: 'plex:100', kind: 'collection', type: 'show', title: 'Bluey', thumbnail: '/b.jpg', continue: { contentId: 'plex:105', title: 'Bingo' } },
      ] },
      { id: 'carry-on', title: 'Up next', items: [
        { id: 'plex:1', kind: 'item', type: 'movie', title: 'Arrival', reason: 'unfinished', percent: 25, playhead: 1800, duration: 3840, playedOn: 'fleet:livingroom-tv' },
        { id: 'plex:2', kind: 'item', type: 'movie', title: 'Two Spots', reason: 'unfinished', percent: 10, playhead: 720, duration: 7200 },
      ] },
      // Rows an older server may still send: never drawn.
      { id: 'time-of-day', title: 'Usually here at this time', items: [{ id: 'plex:300', kind: 'collection', type: 'album', title: 'Morning Album', days: 4 }] },
      { id: 'new', title: 'New', items: [{ id: 'plex:400', kind: 'item', type: 'movie', title: 'Fresh Film' }] },
    ] },
    [CARRY]: { nowPlayingKnown: true,
      items: [
        { contentId: 'plex:1', playhead: 1800, duration: 3840, percent: 47, playedOn: { deviceId: 'fleet:livingroom-tv' }, spots: [
          { deviceId: 'fleet:livingroom-tv', playhead: 1800, duration: 3840, open: true, lastPlayed: '2026-10-02 21:00:00' }] },
        { contentId: 'plex:2', playhead: 720, duration: 7200, spots: [
          { deviceId: 'browser:kid', playhead: 720, duration: 7200, open: true, lastPlayed: '2026-10-02 08:00:00' },
          { deviceId: 'fleet:livingroom-tv', playhead: 4800, duration: 7200, open: true, lastPlayed: '2026-10-01 21:00:00' }] },
      ],
      nowOn: [{ contentId: 'plex:9', title: 'Playing Thing', deviceId: 'fleet:livingroom-tv', state: 'playing', thumbnail: '/p.jpg' }] },
    [PICKS]: { date: '2026-12-01', items: [
      { id: 'plex:700', kind: 'item', type: 'movie', title: 'Paddington', reason: { code: 'unwatched', text: 'Not watched yet' } },
      { id: 'plex:701', kind: 'item', type: 'movie', title: 'Hook', reason: { code: 'favourite', text: 'A favourite, last played 70 days ago' } },
    ] },
    [CONFIG]: { searchScopes: SCOPES, appScreens: { 'fleet:piano-tablet': 'piano' } },
    'api/v1/media/household/favourites': { items: [{ id: 'plex:100' }] },
    ...overrides,
  };
  apiMock.mockImplementation((path, body, method) => {
    if (method && method !== 'GET') return Promise.resolve({ ok: true });
    if (path in data) return Promise.resolve(data[path]);
    return Promise.reject(new Error(`unexpected ${path}`));
  });
}

const readCount = path => apiMock.mock.calls.filter(([requested]) => requested === path).length;

let fleetEntries = {};
const fleetStore = {
  getEntry: (id) => fleetEntries[id] ?? null,
  getAll: () => fleetEntries,
  subscribeAll: () => () => {},
};

function renderHome({ store = fleetStore, registry = SCREENS, devices = DEVICES, outcomes = null, launcher = null, section = null, View = TodayView, aim = null } = {}) {
  return render(
    <MantineProvider>
      <SearchLauncherContext.Provider value={launcher}>
        <DispatchContext.Provider value={outcomes ? { outcomes } : null}>
          <FleetContext.Provider value={{ store, devices, registry }}>
            <CastTargetContext.Provider value={aim}><View section={section} /></CastTargetContext.Provider>
          </FleetContext.Provider>
        </DispatchContext.Provider>
      </SearchLauncherContext.Provider>
    </MantineProvider>
  );
}

const sectionIds = () => [...document.querySelectorAll('[data-testid^="home-row-"]')].map(n => n.dataset.testid);

beforeEach(() => {
  vi.clearAllMocks();
  fleetEntries = { 'livingroom-tv': { snapshot: {
    state: 'playing', position: 600, currentItem: { contentId: 'plex:9', duration: 3000 },
    meta: { playbackOwner: { ownerInstanceId: 'o', playbackRevision: 1 } },
  } } };
  startedByMock.mockImplementation(() => ({ items: [
    { deviceId: 'fleet:livingroom-tv', startedBy: { kind: 'routine', name: 'Evening routine' }, at: '2026-12-01T03:42:00.000Z',
      audience: ['test-kid'], audiencePeople: [{ id: 'test-kid', name: 'Kid' }], surface: 'media' },
  ] }));
  resetApiResourceCache();
  routes();
});

describe('TodayView: sections by job', () => {
  const EVENING = { builtAt: '2026-12-01T03:20:00.000Z', occasions: [
    { id: 'agenda:evening', name: 'Family Evening', target: 'agenda:evening', kind: 'agenda', mode: 'pick', usualScreen: 'fleet:livingroom-tv' },
  ] };
  const withEvening = { 'api/v1/media/occasions': EVENING, 'api/v1/list/agenda/evening': { items: [{ id: 'a' }] } };

  it('draws every section in its place, under its heading, before anything has answered', () => {
    renderHome();
    expect([...document.querySelectorAll('[data-job][aria-busy="true"]')].map(el => el.dataset.job))
      .toEqual(['Up next', 'Usual for today', 'Something for now']);
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['Up next', 'Usual for today', 'Something for now']);
  });

  it('Up next, Usual for today, Something for now; a retry where a read failed', async () => {
    routes(withEvening);
    const { unmount } = renderHome();
    await screen.findByTestId('home-occasion-agenda:evening');
    expect(sectionIds()).toEqual(['home-row-carry-on', 'home-row-occasions', 'home-row-picks']);
    expect(screen.getByTestId('home-row-picks')).toHaveTextContent('Picked by the app');
    unmount();

    resetApiResourceCache();
    routes(); // no occasions route: the read fails
    renderHome();
    await screen.findByTestId('home-row-picks');
    expect(screen.queryByTestId('home-row-occasions')).toBeNull();
    expect(await screen.findByText(/couldn.t load usual for today/i)).toBeInTheDocument();
  });

  it('a section with nothing in it is absent, and the page knows how many stand beside each other', async () => {
    routes({ 'api/v1/media/occasions': { occasions: [] }, [SUGGESTIONS]: { deviceId: 'browser:me', generatedAt: 'g', rows: [] } });
    renderHome();
    await screen.findByTestId('home-row-picks');
    expect([...document.querySelectorAll('[data-job]')].map(el => el.dataset.job)).toEqual(['Something for now']);
    expect(document.querySelector('.home-view--start')).toHaveAttribute('data-sections', '1');
  });

  it('the screen films go to by habit raises its occasion, also with This browser chosen', async () => {
    seedHabits().recordScreen('video', ['livingroom-tv']);
    const usual = (id, screen) => ({ id: `menu:${id}`, name: id, target: `menu:${id}`, kind: 'menu', mode: 'pick', usualScreen: `fleet:${screen}` });
    routes({
      'api/v1/media/occasions': { occasions: [usual('songs', 'kitchen-speaker'), usual('films', 'livingroom-tv')] },
      'api/v1/list/menu/songs': { items: [{ id: 'a' }] }, 'api/v1/list/menu/films': { items: [{ id: 'b' }] },
    });
    const order = () => screen.getAllByTestId(/^home-occasion-/).map((el) => el.dataset.testid);
    renderHome({ aim: { targetIds: [], here: true } });
    await screen.findByTestId('home-occasion-menu:films');
    expect(order()).toEqual(['home-occasion-menu:films', 'home-occasion-menu:songs']);
  });

  it('usual lists of which none could be read are a failure with Retry, also when the rest is empty', async () => {
    const list = 'api/v1/list/agenda/evening';
    routes({
      'api/v1/media/occasions': EVENING,
      [SUGGESTIONS]: { deviceId: 'browser:me', generatedAt: 'g', rows: [] }, [PICKS]: { items: [] },
    }); // no answer for the list: the read fails
    renderHome();
    const said = await screen.findByText(/couldn.t load usual for today/i);
    expect(screen.queryByTestId('home-nothing')).toBeNull();
    const respond = apiMock.getMockImplementation();
    apiMock.mockImplementation((path, ...args) => (path === list ? Promise.resolve({ items: [{ id: 'a' }] }) : respond(path, ...args)));
    fireEvent.click(within(said.closest('[data-job]')).getByRole('button', { name: /retry|try again/i }));
    expect(await screen.findByTestId('home-occasion-agenda:evening')).toBeInTheDocument();
    expect(readCount(list)).toBe(2);
  });

  it('a section that comes on a refresh stands below: the rows and columns already drawn stay for this visit', async () => {
    const items = Array.from({ length: 12 }, (_, i) => ({ id: `plex:9${i}`, kind: 'item', type: 'movie', title: `Film ${i}`, reason: 'unfinished' }));
    const alone = { [SUGGESTIONS]: { deviceId: 'browser:me', generatedAt: 'g8', rows: [{ id: 'carry-on', items }] }, 'api/v1/media/occasions': { occasions: [] } };
    routes({ ...alone, [PICKS]: { items: [] } });
    const { unmount } = renderHome();
    expect(await screen.findByTestId('home-line-carry-on')).toHaveAttribute('data-shown', '9');
    routes(alone);
    await act(async () => { invalidateApiResources((path) => path === PICKS); });
    await screen.findByTestId('home-row-picks');
    expect(sectionIds()).toEqual(['home-row-carry-on', 'home-row-picks']);
    expect(screen.getByTestId('home-line-carry-on')).toHaveAttribute('data-shown', '9');
    expect(document.querySelector('.home-view--start')).toHaveAttribute('data-sections', '1');
    unmount();
    renderHome();
    expect(await screen.findByTestId('home-line-carry-on')).toHaveAttribute('data-shown', '5');
    expect(document.querySelector('.home-view--start')).toHaveAttribute('data-sections', '2');
  });

  it('nothing is drawn above what is already there: a late section comes after the others', async () => {
    vi.useFakeTimers();
    try {
      routes(withEvening);
      const respond = apiMock.getMockImplementation();
      const late = Promise.withResolvers();
      apiMock.mockImplementation((path, ...args) => (path === SUGGESTIONS ? late.promise : respond(path, ...args)));
      await act(async () => { renderHome(); });
      expect(sectionIds()).toEqual([]);
      await act(() => vi.advanceTimersByTimeAsync(1500));
      const jobs = () => [...document.querySelectorAll('[data-job]')].map(el => el.dataset.job);
      expect(jobs()).toEqual(['Usual for today', 'Something for now', 'Up next']);
      expect(sectionIds()).toEqual(['home-row-occasions', 'home-row-picks']);
      await act(async () => { late.resolve(await respond(SUGGESTIONS)); });
      expect(jobs()).toEqual(['Usual for today', 'Something for now', 'Up next']);
      expect(sectionIds()).toEqual(['home-row-occasions', 'home-row-picks', 'home-row-carry-on']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('says nothing of what is on now: that is on Devices', async () => {
    renderHome();
    await screen.findByTestId('home-row-carry-on');
    expect(screen.queryByText('Playing Thing')).toBeNull();
    expect(screen.queryByText('Playing now')).toBeNull();
  });

  it('has no New, no "Usually at this time" and no Recent row, and never reads the recent list', async () => {
    renderHome();
    await screen.findByTestId('home-row-carry-on');
    expect(screen.queryByTestId('home-row-time-of-day')).toBeNull();
    expect(screen.queryByTestId('home-row-new')).toBeNull();
    expect(screen.queryByTestId('home-row-recent')).toBeNull();
    expect(screen.queryByText(/Usually/)).toBeNull();
    expect(readCount(HOUSEHOLD_PATHS.recent)).toBe(0);
  });

  it('with nothing at all, the page says so and leads to the Catalog', async () => {
    routes({
      [SUGGESTIONS]: { deviceId: 'browser:me', generatedAt: 'g0', rows: [], empty: true },
      [CARRY]: { nowPlayingKnown: true, items: [], nowOn: [] },
      [PICKS]: { date: '2026-12-01', items: [] },
      'api/v1/media/occasions': { occasions: [] },
    });
    fleetEntries = {};
    renderHome();
    expect(screen.queryByTestId('home-nothing')).toBeNull();
    const nothing = await screen.findByTestId('home-nothing');
    expect(sectionIds()).toEqual([]);
    fireEvent.click(within(nothing).getByRole('button', { name: 'Browse the catalog' }));
    expect(goToArea).toHaveBeenCalledWith('catalog');
  });

  it('is titled Today, at once, and leaves History to the menu', async () => {
    renderHome();
    expect(screen.getByRole('heading', { level: 1, name: 'Today' })).toBeInTheDocument();
    await screen.findByTestId('home-row-picks');
    expect(screen.queryByText('Favourites')).toBeNull();
    expect(screen.queryByText('History')).toBeNull();
  });
});

describe('another person signs in', () => {
  afterEach(() => localStorage.clear());
  const never = () => apiMock.mockImplementation(() => new Promise(() => {}));
  it.each([['Today', TodayView, 'Arrival'], ['Favourites', FavouritesView, 'Bluey']])('%s: what the first was shown is gone at once, open or opened again', async (_, View, title) => {
    const first = renderHome({ View });
    expect((await screen.findAllByText(title)).length).toBeGreaterThan(0);
    never();
    act(() => setToken('for-the-second'));
    expect(screen.queryByText(title)).toBeNull();
    first.unmount();
    renderHome({ View });
    expect(screen.queryByText(title)).toBeNull();
  });
});

describe('TodayView: Up next', () => {
  const upNext = (items, carry = items) => ({
    [SUGGESTIONS]: { deviceId: 'browser:me', generatedAt: 'gu', empty: false, rows: [{ id: 'carry-on', title: 'Up next', items }] },
    [CARRY]: { nowPlayingKnown: true, nowOn: [], items: carry.map(({ id, ...item }) => ({ contentId: id, ...item })) },
  });
  const lines = (id) => [...screen.getByTestId(`home-tile-carry-on-${id}`).querySelectorAll('.home-tile-line')].map((l) => l.textContent);
  const at = (daysAgo, clock) => {
    const day = new Date(); day.setDate(day.getDate() - daysAgo);
    return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')} ${clock}`;
  };

  it('the first item leads with a filled button that names where it will play; both spots when devices differ', async () => {
    renderHome();
    const arrival = await screen.findByTestId('home-tile-carry-on-plex:1');
    expect(arrival).toHaveAttribute('data-layout', 'lead');
    expect(within(arrival).getByTestId('home-tile-carry-on-plex:1-play')).toHaveTextContent('Resume here');
    expect(screen.getByTestId('home-tile-carry-on-plex:2')).toHaveAttribute('data-layout', 'row');
    await waitFor(() => expect(lines('plex:1')[0]).toBe('34 min left'));
    expect(lines('plex:1')[1]).toMatch(/^Living Room TV/);
    await waitFor(() => expect(lines('plex:2')).toHaveLength(2));
  });

  it('an episode goes by its show and says its number, what is left, and where and when it was on', async () => {
    const episode = (id, more) => ({ id, kind: 'item', type: 'episode', grandparentTitle: 'Harbour Lights', parentTitle: 'Season 2', ...more });
    routes(upNext([
      episode('plex:e4', { title: 'Low Tide', parentIndex: 2, itemIndex: 4, reason: 'unfinished', playhead: 1200, duration: 1800, lastPlayed: at(1, '20:20:00'), playedOn: { deviceId: 'fleet:livingroom-tv' } }),
      episode('plex:e6', { title: 'The Gate', grandparentTitle: 'The Garden', parentIndex: 1, itemIndex: 6, reason: 'next-episode', afterPlayedAt: at(1, '14:00:00'), playedOn: { deviceId: 'fleet:piano-tablet' } }),
    ]));
    renderHome();
    await screen.findByTestId('home-tile-carry-on-plex:e4');
    await waitFor(() => expect(lines('plex:e4')).toEqual(['S2 E4 · 10 min left', 'Living Room TV, last night']));
    expect(lines('plex:e6')).toEqual(['S1 E6 · Next episode', 'Piano Tablet, yesterday']);
    expect(screen.getByTestId('home-tile-carry-on-plex:e4').querySelector('.home-tile-title')).toHaveTextContent('Harbour Lights: Low Tide');
    // Its show is in its name, so nothing over it says it again.
    expect(screen.queryByTestId('home-tile-carry-on-plex:e4-context')).toBeNull();
  });

  it('is absent when the server offers nothing to carry on', async () => {
    routes({ [SUGGESTIONS]: { deviceId: 'browser:me', generatedAt: 'g5', rows: [
      { id: 'favourites', title: 'Favourites', items: [{ id: 'plex:100', kind: 'collection', type: 'show', title: 'Bluey' }] },
    ] } });
    renderHome();
    await screen.findByTestId('home-row-picks');
    expect(screen.queryByTestId('home-row-carry-on')).toBeNull();
  });

  it('a press before the carry-on list is read plays from the place the tile shows', async () => {
    routes({ [CARRY]: new Promise(() => {}) });
    renderHome();
    const tile = await screen.findByTestId('home-tile-carry-on-plex:1');
    fireEvent.click(within(tile).getByTestId('home-tile-carry-on-plex:1-play'));
    expect(dispatchLeafVerb).toHaveBeenCalledWith('playNow', 'plex:1', expect.objectContaining({ id: 'plex:1' }),
      { startAt: 1800, entry: { point: 'home', section: 'carry-on', position: 0 } });
  });

  it('a carry-on picture opens the item; only its ▶ disc plays, continuing from its spot', async () => {
    renderHome();
    const tile = await screen.findByTestId('home-tile-carry-on-plex:1');
    fireEvent.click(within(tile).getByTestId('home-tile-carry-on-plex:1-picture'));
    expect(dispatch).toHaveBeenCalledWith('plex:1', expect.objectContaining({ id: 'plex:1' }), expect.anything());
    expect(dispatchLeafVerb).not.toHaveBeenCalled();
    fireEvent.click(within(tile).getByTestId('home-tile-carry-on-plex:1-play'));
    expect(dispatchLeafVerb).toHaveBeenCalledWith('playNow', 'plex:1', expect.objectContaining({ id: 'plex:1' }),
      { startAt: 1800, entry: { point: 'home', section: 'carry-on', position: 0 } });
  });

  it('draws one small ▶ disc that says where it plays, and a progress bar only for unfinished items', async () => {
    renderHome();
    const arrival = await screen.findByTestId('home-tile-carry-on-plex:1');
    expect(within(arrival).queryByRole('button', { name: /^Play$/ })).toBeNull();
    expect(within(arrival).getByTestId('home-tile-carry-on-plex:1-play')).toHaveAccessibleName('Resume Arrival here');
    expect(arrival.querySelector('.home-tile-progress')).not.toBeNull();
    const pick = await screen.findByTestId('home-tile-picks-plex:700');
    expect(pick.querySelector('.home-tile-progress')).toBeNull();
  });

  it('asks which spot when screens hold different spots', async () => {
    renderHome();
    const tile = await screen.findByTestId('home-tile-carry-on-plex:2');
    await waitFor(() => expect(tile.querySelectorAll('.home-tile-line')).toHaveLength(2));
    fireEvent.click(within(tile).getByTestId('home-tile-carry-on-plex:2-play'));
    const choice = await screen.findByTestId('spot-choice-1');
    expect(choice).toHaveTextContent('1:20:00 on Living Room TV');
    fireEvent.click(choice);
    expect(dispatchLeafVerb).toHaveBeenCalledWith('playNow', 'plex:2', expect.objectContaining({ id: 'plex:2' }),
      { startAt: 4800, entry: { point: 'home', section: 'carry-on', position: 1 } });
  });

  it('shows a date-named item as "<source> · <date>", never the bare date', async () => {
    routes({ [SUGGESTIONS]: { deviceId: 'browser:me', generatedAt: 'g2', empty: false, rows: [
      { id: 'carry-on', title: 'Up next', items: [
        { id: 'plex:77', kind: 'item', type: 'video', title: '20261005', parentTitle: 'Aljazeera', reason: 'unfinished', percent: 30, playhead: 100, duration: 600 },
      ] },
    ] } });
    renderHome();
    const tile = await screen.findByTestId('home-tile-carry-on-plex:77');
    expect(tile).toHaveTextContent(/Aljazeera · Oct 5/);
    expect(tile).not.toHaveTextContent('20261005');
  });

  it('never merges same-named episodes of two shows: each keeps its own resume tile', async () => {
    routes({ [SUGGESTIONS]: { deviceId: 'browser:me', generatedAt: 'g4', empty: false, rows: [
      { id: 'carry-on', title: 'Up next', items: [
        { id: 'plex:71', kind: 'item', type: 'episode', title: 'Pilot', grandparentTitle: 'Show A', reason: 'unfinished', percent: 30, playhead: 100, duration: 1600 },
        { id: 'plex:72', kind: 'item', type: 'episode', title: 'Pilot', grandparentTitle: 'Show B', reason: 'unfinished', percent: 40, playhead: 200, duration: 1600 },
      ] },
    ] } });
    renderHome();
    const a = await screen.findByTestId('home-tile-carry-on-plex:71');
    expect(a).not.toHaveTextContent('editions');
    expect(screen.getByTestId('home-tile-carry-on-plex:72')).not.toHaveTextContent('editions');
  });

  it('See all opens the section whole, as a grid of every tile', async () => {
    renderHome({ section: 'carry-on' });
    const grid = await screen.findByTestId('home-grid-carry-on');
    expect(within(grid).getByTestId('home-tile-carry-on-plex:1')).toBeInTheDocument();
    expect(within(grid).getByTestId('home-tile-carry-on-plex:2')).toBeInTheDocument();
  });
});

describe('TodayView: Something for now', () => {
  it('each pick states its reason in one line', async () => {
    renderHome();
    const tile = await screen.findByTestId('home-tile-picks-plex:700');
    expect(within(tile).getByTestId('home-tile-picks-plex:700-line-0')).toHaveTextContent('Film · Not watched yet');
    expect(screen.getByTestId('home-tile-picks-plex:701')).toHaveTextContent('Film · A favourite, last played 70 days ago');
  });

  it('Surprise me plays one of the picks, and another when pressed again', async () => {
    renderHome();
    fireEvent.click(await screen.findByTestId('home-surprise'));
    fireEvent.click(screen.getByTestId('home-surprise'));
    const played = dispatchLeafVerb.mock.calls.map(([, id]) => id);
    expect(played).toHaveLength(2);
    expect(new Set(played)).toEqual(new Set(['plex:700', 'plex:701']));
    expect(dispatchLeafVerb.mock.calls[0][3]).toEqual({ entry: expect.objectContaining({ point: 'home', section: 'picks' }) });
  });

  it.each([null, 'picks'])('a refused read is not a failed one, on Today and opened whole (%s)', async (section) => {
    const respond = apiMock.getMockImplementation();
    apiMock.mockImplementation((path, ...args) => (path === PICKS ? Promise.reject(Object.assign(new Error('no'), { status: 401 })) : respond(path, ...args)));
    renderHome({ section });
    const said = (await screen.findByText('Sign in to see Something for now')).closest('[role=alert]');
    expect(said).toHaveTextContent(/^Sign in to see Something for nowSign in$/);
  });

  it('a failed read keeps the section\'s space under its heading, and Retry reads it again', async () => {
    const respond = apiMock.getMockImplementation();
    let fail = true;
    apiMock.mockImplementation((path, ...args) => (path === PICKS && fail
      ? Promise.reject(Object.assign(new Error('HTTP 500'), { status: 500 }))
      : respond(path, ...args)));
    localStorage.removeItem('media.home.shapes');
    renderHome();
    await screen.findByText(/Couldn’t load Something for now/);
    const error = screen.getByTestId('home-picks-region');
    expect(within(error).getByRole('heading', { name: 'Something for now' })).toBeInTheDocument();
    expect(error.querySelectorAll('.home-tile--as-row')).toHaveLength(5);
    expect(error).not.toHaveTextContent('500');
    expect(screen.queryByTestId('home-row-picks')).toBeNull();
    fail = false;
    fireEvent.click(within(error).getByRole('button', { name: 'Retry' }));
    expect(await screen.findByTestId('home-tile-picks-plex:700')).toBeInTheDocument();
    expect(readCount(PICKS)).toBe(2);
  });

  it('is absent when there are no picks', async () => {
    routes({ [PICKS]: { date: '2026-12-01', items: [] } });
    renderHome();
    await screen.findByTestId('home-row-carry-on');
    expect(screen.queryByTestId('home-row-picks')).toBeNull();
  });
});

describe('TodayView: partial answers', () => {
  it('reloads once, about 10 s later, when the server says its answer was degraded', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      routes({ [CARRY]: { degraded: true, items: [], nowOn: [] } });
      renderHome();
      await screen.findByTestId('home-row-carry-on');
      expect(readCount(CARRY)).toBe(1);
      await vi.advanceTimersByTimeAsync(10_500);
      await waitFor(() => expect(readCount(CARRY)).toBe(2));
      await vi.advanceTimersByTimeAsync(30_000);
      expect(readCount(CARRY)).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  const partly = (ids, unresolved, generatedAt) => ({ deviceId: 'browser:me', generatedAt, degraded: unresolved > 0, unresolved, rows: ids.length ? [
    { id: 'carry-on', title: 'Up next', items: ids.map(id => ({ id, kind: 'item', type: 'movie', title: `Film ${id}`, reason: 'unfinished', playhead: 1800, duration: 7200 })) },
  ] : [] });
  const drawn = () => [...document.querySelectorAll('[data-testid="home-line-carry-on"] .home-line-cell:not([hidden])')]
    .map(cell => cell.querySelector('.home-tile-title').getAttribute('title') ?? 'place');

  it('shows skeleton rows for unresolved entries and fills them in place after the re-poll; resolved rows keep their order', async () => {
    vi.useFakeTimers();
    try {
      routes({ [SUGGESTIONS]: partly(['plex:1', 'plex:2'], 2, 'g1') });
      await act(async () => { renderHome(); });
      expect(drawn()).toEqual(['Film plex:1', 'Film plex:2', 'place', 'place']);
      expect(screen.getByTestId('home-line-carry-on')).toHaveAttribute('aria-busy', 'true');
      // The server ranks one of the late rows first.
      routes({ [SUGGESTIONS]: partly(['plex:3', 'plex:2', 'plex:1', 'plex:4'], 0, 'g2') });
      await act(() => vi.advanceTimersByTimeAsync(10_000));
      expect(drawn()).toEqual(['Film plex:1', 'Film plex:2', 'Film plex:3', 'Film plex:4']);
      expect(screen.getByTestId('home-line-carry-on')).not.toHaveAttribute('aria-busy');
      // Nor does the read after that move them.
      routes({ [SUGGESTIONS]: partly(['plex:3', 'plex:2', 'plex:1', 'plex:4'], 0, 'g3') });
      await act(async () => { invalidateApiResources(path => path === SUGGESTIONS); });
      expect(drawn()).toEqual(['Film plex:1', 'Film plex:2', 'Film plex:3', 'Film plex:4']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('with nothing named yet the section holds a lead and rows; places nothing came for go, and are not kept past their time', async () => {
    vi.useFakeTimers();
    try {
      routes({ [SUGGESTIONS]: partly([], 2, 'g1') });
      let view;
      await act(async () => { view = renderHome(); });
      expect(drawn()).toEqual(['place', 'place']);
      expect(document.querySelector('[data-testid="home-line-carry-on"] .home-tile--as-lead')).toBeTruthy();
      routes({ [SUGGESTIONS]: partly(['plex:1'], 1, 'g2') });
      await act(() => vi.advanceTimersByTimeAsync(10_000));
      expect(drawn()).toEqual(['Film plex:1']);
      view.unmount();
      resetApiResourceCache();
      // The one more read never answers.
      routes({ [SUGGESTIONS]: partly(['plex:1'], 1, 'g3') });
      await act(async () => { renderHome(); });
      expect(drawn()).toEqual(['Film plex:1', 'place']);
      apiMock.mockImplementation(() => new Promise(() => {}));
      await act(() => vi.advanceTimersByTimeAsync(26_000));
      expect(drawn()).toEqual(['Film plex:1']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('no more places than the section has room for; the opened section keeps them all', async () => {
    const ids = ['plex:1', 'plex:2', 'plex:3', 'plex:4'];
    routes({ [SUGGESTIONS]: partly(ids, 3, 'g1') });
    const view = renderHome();
    await screen.findByTestId('home-line-carry-on');
    expect(drawn()).toHaveLength(5);
    view.unmount();
    renderHome({ section: 'carry-on' });
    const grid = await screen.findByTestId('home-grid-carry-on');
    expect([...grid.querySelectorAll('.home-tile-title')].map(n => n.getAttribute('title') ?? 'place')).toEqual([...ids.map(id => `Film ${id}`), 'place', 'place', 'place']);
  });

  it('revalidates each delayed partial response once and keeps other reads undisturbed', async () => {
    vi.useFakeTimers();
    try {
      const delayed = Promise.withResolvers();
      routes({ [SUGGESTIONS]: { deviceId: 'browser:me', generatedAt: 'gd', degraded: true, rows: [] } });
      const respond = apiMock.getMockImplementation();
      apiMock.mockImplementation((path, ...args) =>
        path === CARRY && readCount(CARRY) === 1 ? delayed.promise : respond(path, ...args));
      await act(async () => { renderHome(); });
      expect(readCount(SUGGESTIONS)).toBe(1);
      expect(readCount(CARRY)).toBe(1);

      await act(() => vi.advanceTimersByTimeAsync(10_000));
      expect(readCount(SUGGESTIONS)).toBe(2);
      expect(readCount(CARRY)).toBe(1);

      await act(async () => { delayed.resolve({ degraded: true, items: [], nowOn: [] }); });
      await act(() => vi.advanceTimersByTimeAsync(10_000));
      expect(readCount(CARRY)).toBe(2);
      await act(() => vi.advanceTimersByTimeAsync(30_000));
      expect(readCount(SUGGESTIONS)).toBe(2);
      expect(readCount(CARRY)).toBe(2);
      expect(readCount(PICKS)).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('cancels the pending recovery for a healthy response and retires all retries when Home unmounts', async () => {
    vi.useFakeTimers();
    try {
      routes({ [CARRY]: { degraded: true, items: [], nowOn: [] } });
      let view;
      await act(async () => { view = renderHome(); });
      await act(() => vi.advanceTimersByTimeAsync(5_000));
      routes({ [CARRY]: { items: [], nowOn: [] }, [SUGGESTIONS]: { deviceId: 'browser:me', generatedAt: 'gx', degraded: true, rows: [] } });
      await act(async () => { invalidateApiResources(path => path === CARRY || path === SUGGESTIONS); });
      expect(readCount(CARRY)).toBe(2);
      expect(readCount(SUGGESTIONS)).toBe(2);
      await act(() => vi.advanceTimersByTimeAsync(5_000));
      expect(readCount(CARRY)).toBe(2);
      expect(readCount(SUGGESTIONS)).toBe(2);
      view.unmount();
      await act(() => vi.advanceTimersByTimeAsync(20_000));
      expect(readCount(CARRY)).toBe(2);
      expect(readCount(SUGGESTIONS)).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('releases a pending partial-response retry while hidden and starts it again on return', async () => {
    vi.useFakeTimers();
    let visibility = 'visible';
    const visible = vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
    try {
      routes({ [CARRY]: { degraded: true, items: [], nowOn: [] } });
      await act(async () => { renderHome(); });
      visibility = 'hidden';
      document.dispatchEvent(new Event('visibilitychange'));
      await act(() => vi.advanceTimersByTimeAsync(20_000));
      expect(readCount(CARRY)).toBe(1);

      visibility = 'visible';
      document.dispatchEvent(new Event('visibilitychange'));
      await act(() => vi.advanceTimersByTimeAsync(10_000));
      expect(readCount(CARRY)).toBe(2);
      await act(() => vi.advanceTimersByTimeAsync(20_000));
      expect(readCount(CARRY)).toBe(2);
    } finally {
      visible.mockRestore();
      vi.useRealTimers();
    }
  });

  it('lets a queued shared invalidation own the partial-response recovery read', async () => {
    vi.useFakeTimers();
    try {
      routes({ [CARRY]: { degraded: true, items: [], nowOn: [] } });
      await act(async () => {
        renderHook(() => useApiResource(CARRY, { swr: true }));
        renderHome();
      });
      expect(readCount(CARRY)).toBe(1);
      routes({ [CARRY]: { items: [], nowOn: [] } });
      await act(async () => {
        invalidateApiResources(path => path === CARRY);
        vi.advanceTimersByTime(10_000);
      });
      expect(readCount(CARRY)).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('tileMeta', () => {
  it('a pick says its reason; a collapsed group keeps the leader\'s meta and appends the edition count', () => {
    expect(tileMeta('picks', { reason: { code: 'added', text: 'Added this week' } }, null, () => null)).toBe('Added this week');
    expect(tileMeta('picks', { type: 'album', reason: { code: 'added', text: 'Added this week' } }, null, () => null)).toBe('Album · Added this week');
    expect(tileMeta('favourites', { continue: { title: 'Ch 2' } }, null, () => null, { editionCount: 4 })).toBe('Next: Ch 2 · 4 editions');
    expect(tileMeta('favourites', {}, null, () => null, { editionCount: 3 })).toBe('3 editions');
  });
});

describe('TodayView: the lead, the rows and what a part belongs to', () => {
  it('the lead has the filled button that says where it plays; a row has a plain ▶', async () => {
    renderHome();
    const lead = await screen.findByTestId('home-tile-carry-on-plex:1');
    expect(lead).toHaveAttribute('data-layout', 'lead');
    expect(within(lead).getByTestId('home-tile-carry-on-plex:1-play')).toHaveTextContent('Resume here');
    const row = screen.getByTestId('home-tile-carry-on-plex:2');
    expect(row).toHaveAttribute('data-layout', 'row');
    expect(within(row).getByTestId('home-tile-carry-on-plex:2-play')).toHaveTextContent('');
  });

  it('what one goes on with says so before its place is read; a next part and a pick are played', async () => {
    const answer = { deviceId: 'browser:me', generatedAt: 'gv', empty: false, rows: [
      { id: 'carry-on', title: 'Up next', items: [
        { id: 'plex:1', kind: 'item', type: 'movie', title: 'Arrival', reason: 'unfinished', playhead: 1800, duration: 3840 },
        { id: 'plex:5', kind: 'item', type: 'audiobook', title: 'Dune', reason: 'unfinished', playhead: 1800, duration: 38400 },
        { id: 'plex:81', kind: 'item', type: 'episode', title: 'Keepy Uppy', reason: 'next-episode' },
      ] },
    ] };
    routes({ [CARRY]: new Promise(() => {}), [SUGGESTIONS]: answer });
    renderHome();
    expect(await screen.findByTestId('home-tile-carry-on-plex:1-play')).toHaveTextContent('Resume here');
    expect(screen.getByTestId('home-tile-carry-on-plex:5-play')).toHaveAccessibleName('Continue Dune here');
    expect(screen.getByTestId('home-tile-carry-on-plex:81-play')).toHaveAccessibleName('Play Keepy Uppy here');
    expect(screen.getByTestId('home-tile-picks-plex:700-play')).toHaveAccessibleName('Play Paddington here');
  });

  it('an episode says its show over its title', async () => {
    routes({ [SUGGESTIONS]: { deviceId: 'browser:me', generatedAt: 'g7', empty: false, rows: [
      { id: 'carry-on', title: 'Up next', items: [
        { id: 'plex:81', kind: 'item', type: 'episode', title: 'Keepy Uppy', reason: 'next-episode', parentTitle: 'Season 1', grandparentTitle: 'Bluey' },
      ] },
    ] } });
    renderHome();
    expect(await screen.findByTestId('home-tile-carry-on-plex:81-context')).toHaveTextContent('Bluey · Season 1');
  });

  it('a section shows its lead and four rows, then See all for the rest', async () => {
    const items = Array.from({ length: 8 }, (_, i) => ({ id: `plex:9${i}`, kind: 'item', type: 'movie', title: `Film ${i}`, reason: 'unfinished' }));
    routes({ [SUGGESTIONS]: { deviceId: 'browser:me', generatedAt: 'g8', empty: false, rows: [{ id: 'carry-on', title: 'Up next', items }] } });
    renderHome();
    await screen.findByTestId('home-tile-carry-on-plex:90');
    expect(SECTION_LIMIT['carry-on']).toBe(5);
    expect(screen.getByTestId('home-line-carry-on')).toHaveAttribute('data-shown', '5');
    fireEvent.click(screen.getByTestId('home-see-all-carry-on'));
    expect(push).toHaveBeenCalledWith('today-section', { section: 'up-next' });
  });

  it('the only section of the page takes the room of the others', async () => {
    const items = Array.from({ length: 12 }, (_, i) => ({ id: `plex:9${i}`, kind: 'item', type: 'movie', title: `Film ${i}`, reason: 'unfinished' }));
    routes({
      [SUGGESTIONS]: { deviceId: 'browser:me', generatedAt: 'g8', empty: false, rows: [{ id: 'carry-on', title: 'Up next', items }] },
      [PICKS]: { items: [] }, 'api/v1/media/occasions': { occasions: [] },
    });
    renderHome();
    expect(await screen.findByTestId('home-line-carry-on')).toHaveAttribute('data-shown', '9');
    expect(screen.getByTestId('home-see-all-carry-on')).toHaveTextContent('See all (3)');
  });

  it('tileContext and tileWhen', () => {
    expect(tileContext({ title: 'Camping', grandparentTitle: 'Bluey', parentTitle: 'Season 1' })).toBe('Bluey · Season 1');
    expect(tileContext({ title: 'Something', parentTitle: 'Abbey Road' })).toBe('Abbey Road');
    expect(tileContext({ grandparentTitle: 'Bluey', parentTitle: 'Season 1' })).toBe('Season 1');
    expect(tileContext({ title: 'Arrival' })).toBeNull();
    expect(tileWhen(null)).toBeNull();
    expect(tileWhen({ lastPlayed: '2020-03-04 21:00:00' })).toMatch(/2020/);
    expect(tileWhen({ reason: 'next-episode', afterPlayedAt: '2020-03-04 21:00:00' })).toMatch(/^Last one .*2020/);
  });
});

describe('TodayView: covers shown together share one frame', () => {
  it('a film, an album and an episode in Carry on declare a mixed set, all in one square frame', async () => {
    const item = (id, type, shape) => ({ id, kind: 'item', type, title: id, reason: 'unfinished', thumbnail: `/${id}.jpg`, art: { url: `/${id}.jpg`, shape } });
    routes({ [SUGGESTIONS]: { deviceId: 'browser:me', generatedAt: 'g10', empty: false, rows: [{ id: 'carry-on', title: 'Up next', items: [
      item('plex:lead', 'movie', 'tall'), item('plex:film', 'movie', 'tall'), item('plex:album', 'album', 'square'), item('plex:ep', 'episode', 'landscape'),
    ] }] } });
    renderHome();
    const frameOf = (id) => screen.getByTestId(`home-tile-carry-on-${id}-picture`).querySelector('.art-frame');
    await screen.findByTestId('home-tile-carry-on-plex:film');
    const rows = ['plex:film', 'plex:album', 'plex:ep'].map(frameOf);
    expect(rows[0].closest('[data-art-mix]')).toHaveAttribute('data-art-mix', 'mixed');
    expect(rows.map((f) => f.getAttribute('data-art-frame'))).toEqual(['square', 'square', 'square']);
    expect(frameOf('plex:lead')).toHaveAttribute('data-art-frame', 'tall');
  });
});

describe('TodayView: something with no name', () => {
  const nameless = (id, more = {}) => ({ id, kind: 'item', type: 'movie', title: null, reason: 'unfinished', playhead: 60, duration: 600, ...more });
  const offering = (items) => ({ [SUGGESTIONS]: { deviceId: 'browser:me', generatedAt: 'g2', empty: false, rows: [{ id: 'carry-on', title: 'Up next', items }] } });
  const names = () => within(screen.getByTestId('home-row-carry-on')).getAllByRole('button', { name: /^Open / }).map((b) => b.getAttribute('aria-label'));

  it('goes by its series where that has a name', async () => {
    routes(offering([nameless('plex:a', { type: 'episode', grandparentTitle: 'Harbor Lane' })]));
    renderHome();
    await screen.findByTestId('home-row-carry-on');
    expect(names()).toEqual(['Open Harbor Lane']);
  });
});

describe('TodayView: a section opened whole', () => {
  it('has the way back to the start page', async () => {
    renderHome({ section: 'carry-on' });
    fireEvent.click(await screen.findByTestId('home-section-back'));
    expect(goToArea).toHaveBeenCalledWith('today');
  });

  it('Something for now keeps Surprise me', async () => {
    renderHome({ section: 'picks' });
    await screen.findByTestId('home-grid-picks');
    expect(screen.getByTestId('home-surprise')).toBeInTheDocument();
  });

  it('Up next with nothing in it says so', async () => {
    routes({ [SUGGESTIONS]: { deviceId: 'browser:me', generatedAt: 'g10', empty: true, rows: [] } });
    renderHome({ section: 'carry-on' });
    expect(await screen.findByTestId('home-section-empty')).toHaveTextContent('Nothing up next');
  });
});

describe('FavouritesView', () => {
  it('with nothing saved says how one is made and offers what has been playing, one step from a favourite', async () => {
    routes({ [SUGGESTIONS]: { deviceId: 'browser:me', generatedAt: 'g9', empty: false, rows: [
      { id: 'carry-on', title: 'Up next', items: [
        { id: 'plex:1', kind: 'item', type: 'movie', title: 'Arrival', reason: 'unfinished', percent: 25, playhead: 1800, duration: 3840 },
      ] },
    ] } });
    renderHome({ View: FavouritesView });
    const empty = await screen.findByTestId('home-favourites-empty');
    expect(empty).toHaveTextContent('No favourites yet.');
    expect(within(empty).getByTestId('home-tile-carry-on-plex:1')).toBeInTheDocument();
    expect(within(empty).getByTestId('home-tile-picks-plex:700')).toBeInTheDocument();
    // Two short lists, by where each offer came from.
    expect(within(screen.getByTestId('home-favourites-offer-carry-on')).getByTestId('home-tile-carry-on-plex:1')).toBeInTheDocument();
    expect(within(screen.getByTestId('home-favourites-offer-picks')).getByTestId('home-tile-picks-plex:700')).toBeInTheDocument();
    expect(within(empty).queryByTestId('home-tile-carry-on-plex:1-play')).toBeNull();
    fireEvent.click(within(empty).getByRole('button', { name: 'Add Arrival to favourites' }));
    await waitFor(() => expect(apiMock.mock.calls.some(([path, , method]) => path === 'api/v1/media/household/favourites' && method === 'POST')).toBe(true));
    fireEvent.click(screen.getByTestId('home-favourites-browse'));
    expect(goToArea).toHaveBeenCalledWith('catalog');
  });

  it('a favourite picture opens, its Continue plays the next part', async () => {
    renderHome({ View: FavouritesView });
    const fav = await screen.findByTestId('home-tile-favourites-plex:100');
    fireEvent.click(within(fav).getByTestId('home-tile-favourites-plex:100-picture'));
    expect(dispatch).toHaveBeenCalledWith('plex:100', expect.objectContaining({ itemType: 'container' }), expect.anything());
    fireEvent.click(within(fav).getByTestId('home-tile-favourites-plex:100-more'));
    fireEvent.click(await screen.findByTestId('home-tile-favourites-plex:100-verb-continue'));
    expect(dispatchLeafVerb).toHaveBeenCalledWith('playNow', 'plex:105', expect.objectContaining({ id: 'plex:105' }),
      { entry: { point: 'home', section: 'favourites', position: 0 } });
  });

  it('collapses editions of one title into one tile that offers them from its menu', async () => {
    const book = (n) => ({ id: `plex:50${n}`, kind: 'collection', type: 'album', title: 'Persuasion' });
    routes({ [SUGGESTIONS]: { deviceId: 'browser:me', generatedAt: 'g3', empty: false, rows: [
      { id: 'favourites', title: 'Favourites', items: [book(1), book(2), book(3), book(4), { id: 'plex:600', kind: 'collection', type: 'album', title: 'Emma' }] },
    ] } });
    renderHome({ View: FavouritesView });
    const tile = await screen.findByTestId('home-tile-favourites-plex:501');
    expect(screen.queryByTestId('home-tile-favourites-plex:502')).toBeNull();
    expect(screen.getByTestId('home-tile-favourites-plex:600')).toBeInTheDocument();
    expect(tile).toHaveTextContent('4 editions');
    fireEvent.click(within(tile).getByTestId('home-tile-favourites-plex:501-more'));
    fireEvent.click(await screen.findByTestId('home-tile-favourites-plex:501-verb-more-more'));
    fireEvent.click(await screen.findByTestId('home-tile-favourites-plex:501-edition-2'));
    expect(dispatch).toHaveBeenCalledWith('plex:503', expect.objectContaining({ id: 'plex:503' }), expect.anything());
  });
});
