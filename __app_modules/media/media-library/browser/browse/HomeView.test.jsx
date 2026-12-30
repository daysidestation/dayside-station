// The start page laid out by job (media-app.md "The start page, section by
// section"): Playing now (dense rows, only when something is on; an app play
// named as its activity with no controls), Carry on (first card larger,
// absent when empty), Something for now (picks with reasons, Surprise me),
// Find (library areas, then favourites), then the History link. No New, no
// "Usually at this time", no Recent row. With nothing at all the page leads
// with Find.
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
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

import { HomeView, tileMeta, tileContext, tileWhen, SECTION_ORDER, SECTION_LIMIT } from "./HomeView.jsx";
import { createFleetStore } from "../fleet/fleetStore.js";
import { FleetContext } from "../fleet/FleetProvider.jsx";
import { DispatchContext } from "../cast/DispatchProvider.jsx";
import { SearchLauncherContext } from "../shell/SearchLauncherContext.js";
import { invalidateApiResources, resetApiResourceCache, useApiResource } from "../../../../../frontend/src/lib/hooks/useApiResource.js";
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
      { id: 'carry-on', title: 'Carry on', items: [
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

function homePage({ store = fleetStore, registry = SCREENS, devices = DEVICES, outcomes = null, launcher = null, section = null, statesSettled } = {}) {
  return (
    <MantineProvider>
      <SearchLauncherContext.Provider value={launcher}>
        <DispatchContext.Provider value={outcomes ? { outcomes } : null}>
          <FleetContext.Provider value={{ store, devices, registry, statesSettled }}>
            <HomeView section={section} />
          </FleetContext.Provider>
        </DispatchContext.Provider>
      </SearchLauncherContext.Provider>
    </MantineProvider>
  );
}
const renderHome = (conditions) => render(homePage(conditions));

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

describe('HomeView: sections by job', () => {
  it('reserves each job in order on the first render', () => {
    renderHome();
    expect([...document.querySelectorAll('[data-job][aria-busy="true"]')].map(el => el.dataset.job))
      .toEqual(['Playing now', 'Carry on', 'Occasions', 'Something for now', 'Find', 'Favourites']);
  });

  it('puts Occasions between Carry on and Something for now, and offers a retry when the read fails', async () => {
    routes({
      'api/v1/media/occasions': { builtAt: '2026-12-01T03:20:00.000Z', occasions: [
        { id: 'agenda:evening', name: 'Family Evening', target: 'agenda:evening', kind: 'agenda', mode: 'pick', usualScreen: 'fleet:livingroom-tv' },
      ] },
      'api/v1/list/agenda/evening': { items: [{ id: 'a' }] },
    });
    const { unmount } = renderHome();
    await screen.findByTestId('home-occasion-agenda:evening');
    await screen.findByTestId('home-row-picks');
    const ids = [...document.querySelectorAll('[data-testid^="home-row-"]')].map(n => n.dataset.testid);
    expect(ids.indexOf('home-row-occasions')).toBe(ids.indexOf('home-row-carry-on') + 1);
    expect(ids.indexOf('home-row-picks')).toBe(ids.indexOf('home-row-occasions') + 1);
    unmount();

    resetApiResourceCache();
    routes(); // no occasions route: the read fails
    renderHome();
    await screen.findByTestId('home-row-picks');
    await waitFor(() => expect(readCount('api/v1/media/occasions')).toBeGreaterThan(0));
    expect(screen.queryByTestId('home-row-occasions')).toBeNull();
    expect(await screen.findByText(/couldn.t load occasions/i)).toBeInTheDocument();
  });

  it('renders the sections in job order: Playing now, Carry on, Something for now, then Find', async () => {
    renderHome();
    await screen.findByTestId('home-row-carry-on');
    await screen.findByTestId('home-row-picks');
    await screen.findByTestId('home-find-music-library');
    expect(sectionIds()).toEqual([
      'home-row-now-on', 'home-row-carry-on', 'home-row-picks', 'home-row-find', 'home-row-favourites',
    ]);
    // Occasions has its slot, between Carry on and Something for now.
    expect(SECTION_ORDER).toEqual(['now-on', 'carry-on', 'occasions', 'picks', 'find']);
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

  it('with nothing at all, the page leads with Find', async () => {
    routes({
      [SUGGESTIONS]: { deviceId: 'browser:me', generatedAt: 'g0', rows: [], empty: true },
      [CARRY]: { nowPlayingKnown: true, items: [], nowOn: [] },
      [PICKS]: { date: '2026-12-01', items: [] },
    });
    fleetEntries = {};
    renderHome();
    await screen.findByTestId('home-find-music-library');
    await waitFor(() => expect(document.querySelector('[data-outcome="loading"]')).toBeNull());
    expect(sectionIds()).toEqual(['home-row-find']);
  });

  it('is titled Today, at once, and leaves History to the menu', async () => {
    renderHome();
    expect(screen.getByRole('heading', { level: 1, name: 'Today' })).toBeInTheDocument();
    await screen.findByTestId('home-row-find');
    expect(screen.queryByText('History')).toBeNull();
  });
});

describe('HomeView: Playing now', () => {
  it('holds the page back until it is known whether a screen has something on, for a moment and no longer', async () => {
    localStorage.removeItem('media.home.now-on');
    vi.useFakeTimers();
    try {
      apiMock.mockImplementation(() => new Promise(() => {}));
      renderHome();
      const page = document.querySelector('.home-view--start');
      expect(page).toHaveAttribute('data-now-on', 'unknown');
      await act(async () => { vi.advanceTimersByTime(1_000); });
      expect(page).not.toHaveAttribute('data-now-on');
    } finally { vi.useRealTimers(); }
  });

  it('draws the page as soon as that is known, and at once where the place is held already', async () => {
    localStorage.removeItem('media.home.now-on');
    const { unmount } = renderHome();
    await screen.findByTestId('home-now-livingroom-tv');
    expect(document.querySelector('.home-view--start')).not.toHaveAttribute('data-now-on');
    unmount();
    resetApiResourceCache();
    apiMock.mockImplementation(() => new Promise(() => {}));
    renderHome();
    expect(document.querySelector('.home-view--start')).not.toHaveAttribute('data-now-on');
    localStorage.removeItem('media.home.now-on');
  });

  it('holds the room of the time and the buttons until the screens have answered', async () => {
    fleetEntries = {};
    routes({ [CARRY]: { nowPlayingKnown: true, items: [], nowOn: [{ contentId: 'plex:9', title: 'Playing Thing', deviceId: 'fleet:livingroom-tv', state: 'playing', position: null }] } });
    const { rerender } = renderHome({ statesSettled: false });
    const row = await screen.findByTestId('home-now-livingroom-tv');
    const room = row.querySelector('.home-now-room');
    expect(room).toHaveAttribute('aria-hidden', 'true');
    expect(room).toHaveTextContent(/Pause.*Stop.*Remote.*Move here/);
    expect(row.querySelector('.home-now-progress')).not.toBeNull();
    expect(within(row).queryByRole('button', { name: /Pause|Stop|Remote|Move here/ })).toBeNull();
    rerender(homePage({ statesSettled: true }));
    expect(row.querySelector('.home-now-room')).toBeNull();
    expect(row.querySelector('.home-now-progress')).toBeNull();
  });

  it('a dense row per screen: picture, title, screen with who started it, faces, progress with time left, then the controls', async () => {
    renderHome();
    const row = await screen.findByTestId('home-now-livingroom-tv');
    expect(row).toHaveTextContent('Playing Thing');
    await waitFor(() => expect(within(row).getByTestId('home-now-livingroom-tv-where')).toHaveTextContent(/Living Room TV · started by Evening routine/));
    expect(within(row).getByTestId('home-now-livingroom-tv-left')).toHaveTextContent('40 min left');
    expect(within(row).getByRole('progressbar')).toBeInTheDocument();
    // Who is in the room: a photo from the household's user images, never a letter circle.
    await waitFor(() => expect(row.querySelector('img[src="/static/img/users/test-kid"]')).not.toBeNull());
    expect(row).toHaveTextContent('Kid');
    for (const name of [/Pause/, /Stop/, /Remote/, /Move here/]) expect(within(row).getByRole('button', { name })).toBeInTheDocument();
    fireEvent.click(within(row).getByRole('button', { name: /Remote/ }));
    expect(push).toHaveBeenCalledWith('peek', { deviceId: 'livingroom-tv' });
  });

  it('a paused screen offers Resume', async () => {
    fleetEntries['livingroom-tv'].snapshot.state = 'paused';
    renderHome();
    const row = await screen.findByTestId('home-now-livingroom-tv');
    expect(within(row).getByRole('button', { name: /Resume/ })).toBeInTheDocument();
  });

  it('is absent when nothing is on', async () => {
    routes({ [CARRY]: { nowPlayingKnown: true, items: [], nowOn: [] } });
    renderHome();
    await screen.findByTestId('home-row-carry-on');
    expect(screen.queryByTestId('home-row-now-on')).toBeNull();
  });

  it('an app play is named as its activity and shows no controls', async () => {
    routes({ [CARRY]: { nowPlayingKnown: true, items: [], nowOn: [
      { contentId: 'plex:lesson', title: 'Lesson 4 video', deviceId: 'fleet:piano-tablet', state: 'playing' },
    ] } });
    fleetEntries = { 'piano-tablet': { snapshot: { state: 'playing', currentItem: { contentId: 'plex:lesson' }, meta: { playbackOwner: { ownerInstanceId: 'p' } } } } };
    renderHome();
    const row = await screen.findByTestId('home-now-piano-tablet');
    expect(row).toHaveAttribute('data-app', 'true');
    expect(within(row).getByTestId('home-now-piano-tablet-title')).toHaveTextContent('Piano lesson');
    await waitFor(() => expect(row).toHaveTextContent('Piano Tablet · Lesson 4 video'));
    expect(within(row).queryAllByRole('button')).toHaveLength(0);
  });

  it('a play the started-by context says an app made is an app play too', async () => {
    routes({ [CARRY]: { nowPlayingKnown: true, items: [], nowOn: [
      { contentId: 'plex:ride', title: 'Ride 12', deviceId: 'fleet:livingroom-tv', state: 'playing' },
    ] } });
    startedByMock.mockImplementation(() => ({ items: [{ deviceId: 'fleet:livingroom-tv', startedBy: null, surface: 'fitness', audiencePeople: [] }] }));
    fleetEntries['livingroom-tv'].snapshot.currentItem.contentId = 'plex:ride';
    renderHome();
    const row = await screen.findByTestId('home-now-livingroom-tv');
    await waitFor(() => expect(within(row).getByTestId('home-now-livingroom-tv-title')).toHaveTextContent('Workout'));
    expect(within(row).queryAllByRole('button')).toHaveLength(0);
  });

  it('a speaker that is starting reads "Starting on …" as the cast code says it', async () => {
    routes({ [CARRY]: { nowPlayingKnown: true, items: [], nowOn: [] } });
    const outcomes = new Map([['a1', { kind: 'play', distance: 'far', status: 'running', targetId: 'kitchen-speaker', item: { contentId: 'plex:song', title: 'Song' } }]]);
    renderHome({ outcomes });
    const row = await screen.findByTestId('home-now-kitchen-speaker');
    expect(within(row).getByTestId('home-now-kitchen-speaker-starting')).toHaveTextContent('Starting on Kitchen speaker…');
    expect(within(row).queryByRole('button', { name: /Pause|Stop|Remote|Move here/ })).toBeNull();
  });

  it('offers Move here only after a live playback owner arrives for the screen', async () => {
    const store = createFleetStore();
    renderHome({ store });
    const row = await screen.findByTestId('home-now-livingroom-tv');
    expect(within(row).queryByRole('button', { name: /Move here/ })).toBeNull();
    act(() => store.receive({
      deviceId: 'livingroom-tv', ts: new Date().toISOString(),
      snapshot: { state: 'playing', currentItem: { contentId: 'plex:9' }, meta: { playbackOwner: { ownerInstanceId: 'tv', playbackRevision: 1 } } },
    }));
    expect(within(row).getByRole('button', { name: /Move here/ })).toBeInTheDocument();
  });

  it('never shows a machine browser name: an unnamed browser is "a browser"', async () => {
    routes({ [CARRY]: { nowPlayingKnown: true, items: [], nowOn: [{ contentId: 'plex:9', title: 'Playing Thing', deviceId: 'browser:kid', state: 'playing' }] } });
    renderHome({ registry: { ...SCREENS, screens: [{ id: 'browser:kid', name: 'Browser 4778f429', aliases: [] }] } });
    const row = await screen.findByTestId('home-now-browser:kid');
    await waitFor(() => expect(row).toHaveTextContent('a browser'));
    expect(document.body.textContent).not.toMatch(/Browser [0-9a-f]{8}/);
  });
});

describe('HomeView: Carry on', () => {
  it('the first card is larger; each says where it stopped, both spots when screens differ', async () => {
    renderHome();
    const arrival = await screen.findByTestId('home-tile-carry-on-plex:1');
    expect(arrival).toHaveClass('home-tile--large');
    expect(screen.getByTestId('home-tile-carry-on-plex:2')).not.toHaveClass('home-tile--large');
    await waitFor(() => expect(within(arrival).getByTestId('home-tile-carry-on-plex:1-line-0')).toHaveTextContent('34 min left · Living Room TV'));
    const two = screen.getByTestId('home-tile-carry-on-plex:2');
    await waitFor(() => expect(two.querySelectorAll('.home-tile-line')).toHaveLength(2));
  });

  it('is absent when the server offers nothing to carry on', async () => {
    routes({ [SUGGESTIONS]: { deviceId: 'browser:me', generatedAt: 'g5', rows: [
      { id: 'favourites', title: 'Favourites', items: [{ id: 'plex:100', kind: 'collection', type: 'show', title: 'Bluey' }] },
    ] } });
    renderHome();
    await screen.findByTestId('home-row-favourites');
    expect(screen.queryByTestId('home-row-carry-on')).toBeNull();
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
    expect(within(arrival).getByTestId('home-tile-carry-on-plex:1-play')).toHaveAccessibleName(/^Play .+ here$/);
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
      { id: 'carry-on', title: 'Carry on', items: [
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
      { id: 'carry-on', title: 'Carry on', items: [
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
    expect(screen.queryByTestId('home-row-now-on')).toBeNull();
  });
});

describe('HomeView: Something for now', () => {
  it('each pick states its reason in one line', async () => {
    renderHome();
    const tile = await screen.findByTestId('home-tile-picks-plex:700');
    expect(within(tile).getByTestId('home-tile-picks-plex:700-line-0')).toHaveTextContent('Not watched yet');
    expect(screen.getByTestId('home-tile-picks-plex:701')).toHaveTextContent('A favourite, last played 70 days ago');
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

  it('a failed read keeps the section\'s space under its heading, and Retry reads it again', async () => {
    const respond = apiMock.getMockImplementation();
    let fail = true;
    apiMock.mockImplementation((path, ...args) => (path === PICKS && fail
      ? Promise.reject(Object.assign(new Error('HTTP 500'), { status: 500 }))
      : respond(path, ...args)));
    localStorage.removeItem('media.home.shapes');
    renderHome();
    const error = await screen.findByTestId('home-picks-region');
    await waitFor(() => expect(error).toHaveTextContent('Couldn’t load Something for now'));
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

describe('HomeView: Find', () => {
  it('library areas from the search scopes: one library opens Browse there, others open the narrowed search', async () => {
    const launcher = { openSearchIn: vi.fn() };
    renderHome({ launcher });
    fireEvent.click(await screen.findByTestId('home-find-music-library'));
    expect(push).toHaveBeenCalledWith('browse', { path: 'plex/library/sections/5/all', label: 'Music' });
    fireEvent.click(screen.getByTestId('home-find-video-movies'));
    expect(launcher.openSearchIn).toHaveBeenCalledWith('video-movies');
    fireEvent.click(screen.getByTestId('home-browse'));
    expect(goToArea).toHaveBeenCalledWith('catalog');
  });

  it('favourites follow the areas; a favourite picture opens, its Continue plays the next part', async () => {
    renderHome();
    const fav = await screen.findByTestId('home-tile-favourites-plex:100');
    expect(screen.getByTestId('home-row-find')).toContainElement(fav);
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
    renderHome();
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

describe('HomeView: partial answers', () => {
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
    { id: 'carry-on', title: 'Carry on', items: ids.map(id => ({ id, kind: 'item', type: 'movie', title: `Film ${id}`, reason: 'unfinished', playhead: 1800, duration: 7200 })) },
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
    expect(tileMeta('favourites', { continue: { title: 'Ch 2' } }, null, () => null, { editionCount: 4 })).toBe('Next: Ch 2 · 4 editions');
    expect(tileMeta('favourites', {}, null, () => null, { editionCount: 3 })).toBe('3 editions');
  });
});

describe('HomeView: the lead, the rows and what a part belongs to', () => {
  it('the lead has the filled button that says where it plays; a row has a plain ▶', async () => {
    renderHome();
    const lead = await screen.findByTestId('home-tile-carry-on-plex:1');
    expect(lead).toHaveAttribute('data-layout', 'lead');
    expect(within(lead).getByTestId('home-tile-carry-on-plex:1-play')).toHaveTextContent('Play here');
    const row = screen.getByTestId('home-tile-carry-on-plex:2');
    expect(row).toHaveAttribute('data-layout', 'row');
    expect(within(row).getByTestId('home-tile-carry-on-plex:2-play')).toHaveTextContent('');
  });

  it('an episode says its show over its title', async () => {
    routes({ [SUGGESTIONS]: { deviceId: 'browser:me', generatedAt: 'g7', empty: false, rows: [
      { id: 'carry-on', title: 'Carry on', items: [
        { id: 'plex:81', kind: 'item', type: 'episode', title: 'Keepy Uppy', reason: 'next-episode', parentTitle: 'Season 1', grandparentTitle: 'Bluey' },
      ] },
    ] } });
    renderHome();
    expect(await screen.findByTestId('home-tile-carry-on-plex:81-context')).toHaveTextContent('Bluey · Season 1');
  });

  it('a section shows its lead and four rows, then See all for the rest', async () => {
    const items = Array.from({ length: 8 }, (_, i) => ({ id: `plex:9${i}`, kind: 'item', type: 'movie', title: `Film ${i}`, reason: 'unfinished' }));
    routes({ [SUGGESTIONS]: { deviceId: 'browser:me', generatedAt: 'g8', empty: false, rows: [{ id: 'carry-on', title: 'Carry on', items }] } });
    renderHome();
    await screen.findByTestId('home-tile-carry-on-plex:90');
    expect(SECTION_LIMIT['carry-on']).toBe(5);
    expect(screen.getByTestId('home-line-carry-on')).toHaveAttribute('data-shown', '5');
    fireEvent.click(screen.getByTestId('home-see-all-carry-on'));
    expect(push).toHaveBeenCalledWith('home-section', { section: 'carry-on' });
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

describe('HomeView: covers shown together share one frame', () => {
  it('a film, an album and an episode in Carry on declare a mixed set, all in one square frame', async () => {
    const item = (id, type, shape) => ({ id, kind: 'item', type, title: id, reason: 'unfinished', thumbnail: `/${id}.jpg`, art: { url: `/${id}.jpg`, shape } });
    routes({ [SUGGESTIONS]: { deviceId: 'browser:me', generatedAt: 'g10', empty: false, rows: [{ id: 'carry-on', title: 'Carry on', items: [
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

describe('HomeView: something with no name', () => {
  const nameless = (id, more = {}) => ({ id, kind: 'item', type: 'movie', title: null, reason: 'unfinished', playhead: 60, duration: 600, ...more });
  const offering = (items) => ({ [SUGGESTIONS]: { deviceId: 'browser:me', generatedAt: 'g2', empty: false, rows: [{ id: 'carry-on', title: 'Carry on', items }] } });
  const names = () => within(screen.getByTestId('home-row-carry-on')).getAllByRole('button', { name: /^Open / }).map((b) => b.getAttribute('aria-label'));

  it('goes by its series where that has a name', async () => {
    routes(offering([nameless('plex:a', { type: 'episode', grandparentTitle: 'Harbor Lane' })]));
    renderHome();
    await screen.findByTestId('home-row-carry-on');
    expect(names()).toEqual(['Open Harbor Lane']);
  });
});

describe('HomeView: a section opened whole', () => {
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

  it('an opened pick says its kind over its name; on the start page it does not', async () => {
    const opened = renderHome({ section: 'picks' });
    await screen.findByTestId('home-grid-picks');
    const kinds = screen.getAllByTestId(/^home-tile-picks-.*-context$/);
    expect(kinds.length).toBeGreaterThan(0);
    for (const kind of kinds) expect(kind.textContent).toMatch(/^(Film|TV Show|Album|Song|Episode|Book|Playlist|Collection)$/);
    opened.unmount();
    renderHome();
    await screen.findByTestId('home-view');
    await screen.findByTestId('home-row-picks');
    expect(screen.queryAllByTestId(/^home-tile-picks-.*-context$/)).toHaveLength(0);
  });

  it('Favourites with nothing saved says how one is made and offers what has been playing, one step from a favourite', async () => {
    routes({ [SUGGESTIONS]: { deviceId: 'browser:me', generatedAt: 'g9', empty: false, rows: [
      { id: 'carry-on', title: 'Carry on', items: [
        { id: 'plex:1', kind: 'item', type: 'movie', title: 'Arrival', reason: 'unfinished', percent: 25, playhead: 1800, duration: 3840 },
      ] },
    ] } });
    renderHome({ section: 'favourites' });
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

  it('Carry on with nothing in it says so', async () => {
    routes({ [SUGGESTIONS]: { deviceId: 'browser:me', generatedAt: 'g10', empty: true, rows: [] } });
    renderHome({ section: 'carry-on' });
    expect(await screen.findByTestId('home-section-empty')).toHaveTextContent('Nothing to carry on');
  });
});
