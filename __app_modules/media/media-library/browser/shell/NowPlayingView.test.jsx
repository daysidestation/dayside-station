import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { FleetContext } from "../fleet/FleetProvider.jsx";
import { CastTargetProvider } from "../cast/CastTargetProvider.jsx";

const transport = {
  play: vi.fn(), pause: vi.fn(), stop: vi.fn(),
  seekAbs: vi.fn(), seekRel: vi.fn(), skipNext: vi.fn(), skipPrev: vi.fn(),
};
const config = { setShuffle: vi.fn(), setRepeat: vi.fn(), setVolume: vi.fn() };
const state = { snapshot: null, mediaElement: null, controller: null };
const hostClaimSpy = vi.fn();
vi.mock("../controller/useSessionController.js", () => ({
  useSessionController: () => ({
    controller: state.controller ?? { getMediaElement: () => state.mediaElement },
    snapshot: state.snapshot,
    transport,
    config,
    capabilities: { seekable: true, acked: false },
    portability: { snapshotForHandoff: () => state.snapshot },
  }),
}));
vi.mock("../controller/usePlaybackPosition.js", () => ({
  usePlaybackPosition: () => ({ seconds: 30, ts: 0 }),
}));
vi.mock("../session/usePlayerHost.js", () => ({ usePlayerHost: (...args) => hostClaimSpy(...args) }));
const pop = vi.fn();
let backDestination = 'Catalog';
vi.mock("./NavProvider.jsx", () => ({ useNav: () => ({ pop, push: vi.fn(), view: 'now-playing', backDestination }) }));
vi.mock("./QueuePanel.jsx", () => ({ QueuePanel: () => <div data-testid="queue-stub" /> }));
vi.mock("../household/PlayedEarlier.jsx", () => ({ PlayedEarlier: () => <div data-testid="played-earlier-stub" /> }));
const lastPlayed = { row: null };
vi.mock("./PeekLastOn.jsx", () => ({
  useLastPlay: () => ({ row: lastPlayed.row, loading: lastPlayed.loading === true }),
  PeekLastArtShape: () => <span data-testid="last-art-shape" />,
  PeekLastLineShape: () => <span data-testid="last-line-shape" />,
  PeekLastOnLine: ({ row, label }) => (row ? <div data-testid="peek-last-on">{label} {row.title}</div> : null),
}));
vi.mock("./SessionControlsPanel.jsx", () => ({
  SessionControlsPanel: () => <div data-testid="session-controls-stub" />,
  SessionControlMenuItems: () => <div data-testid="session-menu-items-stub" />,
}));
vi.mock("./LineUpOffer.jsx", () => ({ LineUpOffer: () => null }));
vi.mock("../cast/DispatchTargetPicker.jsx", () => ({
  DispatchTargetPicker: () => <div data-testid="picker-stub" />,
}));

import { NowPlayingView } from "./NowPlayingView.jsx";
import { DismissContext, DismissStackProvider } from "@/lib/ui/dismiss/DismissStackProvider.jsx";

const emptyFleetEntries = new Map();
const fleetStore = {
  subscribeAll: () => () => {},
  getAll: () => emptyFleetEntries,
  getEntry: () => null,
};

function renderNowPlayingTree({ devices = [] } = {}) {
  return (
    <MantineProvider>
      <FleetContext.Provider value={{ devices, store: fleetStore }}>
        <CastTargetProvider><NowPlayingView /></CastTargetProvider>
      </FleetContext.Provider>
    </MantineProvider>
  );
}

function renderNowPlaying(opts = {}) {
  return render(renderNowPlayingTree(opts));
}

const openMore = () => fireEvent.click(screen.getByTestId('np-more'));

function makeSnapshot({ item, index = 1, containerTitle = 'Primary Songs' } = {}) {
  const items = [0, 1, 2].map((i) => ({
    queueItemId: `q${i}`,
    contentId: `singalong:primary/${i + 4}`,
    title: `Primary Song ${i + 4}`,
    priority: 'queue',
    ...(containerTitle ? { containerTitle } : {}),
  }));
  return {
    state: 'playing',
    position: 30,
    currentItem: item !== undefined ? item : {
      contentId: 'singalong:primary/5',
      title: 'Primary Song 5',
      duration: 180,
      thumbnail: '/api/v1/thumb/5.jpg',
      format: 'video',
    },
    queue: { items, currentIndex: index, upNextCount: 0 },
    config: { shuffle: false, repeat: 'off', volume: 100, shader: null },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  state.snapshot = makeSnapshot();
  state.mediaElement = null;
  state.controller = null;
});

describe('NowPlayingView: Add to home screen (phone app only)', () => {
  // Add to home screen is an item of More ⋯ (Now Playing ruling 2026-11-27).
  const pinButton = () => { if (!screen.queryByTestId('np-more-menu')) openMore(); return screen.queryByRole('menuitem', { name: /add to home screen/i }); };
  const withPlaylist = () => {
    const snap = makeSnapshot({ containerTitle: 'Primary Songs' });
    snap.queue.items = snap.queue.items.map((entry) => ({ ...entry, containerContentId: 'singalong:primary' }));
    return snap;
  };
  afterEach(() => { delete globalThis.dayside; });

  it('is absent in an ordinary browser', () => {
    state.snapshot = withPlaylist();
    renderNowPlaying();
    expect(pinButton()).toBeNull();
  });

  it('is absent on a kiosk bridge that cannot pin', () => {
    globalThis.dayside = { launch: vi.fn(), screen: vi.fn() };
    state.snapshot = withPlaylist();
    renderNowPlaying();
    expect(pinButton()).toBeNull();
  });

  it('is absent when the phone says it cannot pin', () => {
    globalThis.dayside = { canPinMedia: vi.fn(() => false), pinMedia: vi.fn() };
    state.snapshot = withPlaylist();
    renderNowPlaying();
    expect(pinButton()).toBeNull();
  });

  it('pins the playlist the item was played from', () => {
    const pinMedia = vi.fn(() => ({ accepted: true }));
    globalThis.dayside = { canPinMedia: vi.fn(() => true), pinMedia };
    state.snapshot = withPlaylist();
    renderNowPlaying();
    fireEvent.click(pinButton());
    const sent = JSON.parse(pinMedia.mock.calls[0][0]);
    expect(sent).toEqual({ contentId: 'singalong:primary', label: 'Primary Songs' });
  });

  it('pins the item itself when nothing contains it', () => {
    const pinMedia = vi.fn(() => ({ accepted: true }));
    globalThis.dayside = { canPinMedia: vi.fn(() => true), pinMedia };
    state.snapshot = makeSnapshot({ containerTitle: null });
    renderNowPlaying();
    fireEvent.click(pinButton());
    expect(JSON.parse(pinMedia.mock.calls[0][0])).toEqual({ contentId: 'singalong:primary/5', label: 'Primary Song 5' });
  });
});

describe('NowPlayingView', () => {
  it('on a phone, the aim (where the next ▶ goes) sits after the queue at the thumb, never in the hero (RELY.12a)', () => {
    localStorage.setItem('media-app.cast-target', JSON.stringify({
      mode: 'transfer', targetIds: ['office-tv'], activityAt: Date.now(), exemptionStartedAt: null,
    }));
    const original = window.matchMedia;
    window.matchMedia = (query) => ({ matches: true, media: query, addEventListener() {}, removeEventListener() {} });
    try {
      renderNowPlaying({ devices: [{ id: 'office-tv', name: 'Office TV', location: 'Office' }] });
      expect(screen.getByTestId('aim-label')).toHaveTextContent('Playing on Office TV · Office');
      expect(screen.getByTestId('aim-label').closest('.np-hero')).toBeNull();
      expect(screen.getByTestId('aim-label').closest('.np-queue')).not.toBeNull();
    } finally { window.matchMedia = original; }
  });

  it('does not repeat the aim in the page on wider screens (the search box carries it)', () => {
    renderNowPlaying();
    expect(screen.queryByTestId('aim-label')).toBeNull();
  });

  it('one hero: the title once, the subtitle, where it plays — and no inline device list', () => {
    renderNowPlaying();
    expect(screen.getAllByText('Primary Song 5')).toHaveLength(1);
    expect(screen.getByTestId('np-meta-context')).toHaveTextContent('Primary Songs');
    expect(screen.getByTestId('np-where')).toHaveTextContent('Playing in this browser');
    expect(screen.queryByTestId('handoff-section')).toBeNull();
    expect(screen.queryByTestId('picker-stub')).toBeNull();
    expect(screen.getByTestId('np-play-on')).toBeInTheDocument();
  });

  it('Play on… opens the one picker (moving and several screens live inside it)', async () => {
    renderNowPlaying();
    fireEvent.click(screen.getByTestId('np-play-on'));
    expect(await screen.findByTestId('handoff-section')).toBeInTheDocument();
    expect(screen.getByTestId('picker-stub')).toBeInTheDocument();
  });

  it('←/→ seek 10 s while nothing is being typed', () => {
    renderNowPlaying();
    fireEvent.keyDown(document.body, { key: 'ArrowRight' });
    expect(transport.seekRel).toHaveBeenLastCalledWith(10);
    fireEvent.keyDown(document.body, { key: 'ArrowLeft' });
    expect(transport.seekRel).toHaveBeenLastCalledWith(-10);
    const input = document.createElement('input');
    document.body.appendChild(input);
    transport.seekRel.mockClear();
    fireEvent.keyDown(input, { key: 'ArrowRight' });
    expect(transport.seekRel).not.toHaveBeenCalled();
    input.remove();
  });

  it('the poster always belongs to the CURRENT item: follows it, clears with it', () => {
    const video = (id, thumb) => makeSnapshot({ item: { contentId: id, title: id, format: 'video', thumbnail: thumb } });
    state.snapshot = video('plex:1', '/thumb/one.jpg');
    const { rerender } = renderNowPlaying();
    const host = () => screen.getByTestId('now-playing-host');
    expect(host().style.backgroundImage).toContain('/thumb/one.jpg');
    state.snapshot = video('plex:2', '/thumb/two.jpg');
    rerender(renderNowPlayingTree());
    expect(host().style.backgroundImage).toContain('/thumb/two.jpg');
    expect(host().style.backgroundImage).not.toContain('/thumb/one.jpg');
    state.snapshot = video('plex:3', null);
    rerender(renderNowPlayingTree());
    expect(host().style.backgroundImage).toBe('');
    expect(host()).not.toHaveClass('now-playing-host--poster');
  });

  it('shows a video\'s poster in the video area and no second art box', () => {
    renderNowPlaying();
    expect(screen.queryByTestId('np-meta-art')).toBeNull();
    expect(screen.getByTestId('now-playing-host')).toHaveClass('now-playing-host--poster');
    expect(screen.getByTestId('now-playing-host').style.backgroundImage).toContain('/api/v1/thumb/5.jpg');
  });

  it.each(['format', 'mediaType'])('keeps HLS video expansion available for %s descriptors', field => {
    state.snapshot = makeSnapshot({ item: { contentId: 'plex:55854', title: 'Arrival', [field]: 'hls_video' } });
    renderNowPlaying();
    expect(screen.getByRole('button', { name: 'Expand video', exact: true })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Expand video', exact: true }));
    expect(hostClaimSpy).toHaveBeenLastCalledWith(expect.any(Object), 2, true, { forceShader: 'focused' });
  });

  it('keeps video expansion available for a paused contentId-only item when the actual native node is VIDEO', () => {
    state.snapshot = makeSnapshot({
      item: { contentId: 'plex:arrival', title: 'Arrival' },
    });
    state.snapshot.state = 'paused';
    state.mediaElement = document.createElement('video');

    renderNowPlaying();

    expect(screen.getByRole('button', { name: 'Expand video', exact: true })).toBeVisible();
    expect(screen.getByTestId('np-rate')).toBeDisabled();
  });

  it('shows artwork and title when expanded audio is opened', () => {
    state.snapshot = makeSnapshot({
      item: {
        contentId: 'plex:audio-1',
        title: 'Audio Arrival',
        format: 'audio',
        thumbnail: '/api/v1/thumb/audio-1.jpg',
      },
    });

    renderNowPlaying();

    fireEvent.click(screen.getByRole('button', { name: 'Expand audio', exact: true }));

    expect(screen.getByRole('button', { name: 'Shrink audio', exact: true })).toBeVisible();
    expect(screen.getByTestId('np-meta-art')).toHaveAttribute('src', '/api/v1/thumb/audio-1.jpg');
    // Expanded, the title rides on the control bar's lead.
    expect(screen.getByTestId('now-playing-title')).toHaveTextContent('Audio Arrival');
    expect(screen.getByTestId('np-transport')).toContainElement(screen.getByTestId('now-playing-title'));
  });

  it('keeps the exact "Now Playing: <title>" heading', () => {
    renderNowPlaying();
    expect(screen.getByTestId('now-playing-title')).toHaveTextContent('Now Playing: Primary Song 5');
  });

  it('renders the title and its context from the current item without raw ids', () => {
    renderNowPlaying();
    const hero = screen.getByTestId('now-playing-view').querySelector('.np-titles');
    expect(within(hero).getByTestId('now-playing-title')).toHaveTextContent('Primary Song 5');
    expect(within(hero).getByTestId('np-meta-context')).toHaveTextContent('Primary Songs');
    expect(hero.textContent).not.toMatch(/singalong:/);
    expect(hero.textContent).not.toMatch(/2 of 3/);
  });

  it('omits lines it cannot fill — never falls back to a raw id', () => {
    state.snapshot = makeSnapshot({
      item: { contentId: 'plex:999', title: null, duration: null },
      containerTitle: null,
    });
    renderNowPlaying();
    const hero = screen.getByTestId('now-playing-view').querySelector('.np-titles');
    expect(within(hero).queryByTestId('np-meta-context')).toBeNull();
    expect(hero.textContent).not.toContain('plex:999');
    expect(hero.textContent).not.toContain('Untitled');
  });

  it('mounts the seek row and full transport for the current item', () => {
    renderNowPlaying();
    expect(screen.getByTestId('np-seek')).toBeInTheDocument();
    expect(screen.getByTestId('np-transport')).toBeInTheDocument();
    expect(screen.getByTestId('np-rew')).toBeInTheDocument();
    expect(screen.getByTestId('np-ffw')).toBeInTheDocument();
  });

  it('keeps speed visible but unavailable without a controller rate capability', () => {
    renderNowPlaying();
    expect(screen.getByTestId('np-rate')).toBeDisabled();
    expect(screen.getByText('Playback speed is not available for this screen')).toBeInTheDocument();
  });

  it('names the item waiting in a stopped queue instead of saying nothing is there', () => {
    state.snapshot = makeSnapshot({ item: null, index: -1 });
    renderNowPlaying();
    expect(screen.getByTestId('now-playing-title')).toHaveTextContent('Ready to play: Primary Song 4');
  });

  it('shows the empty state when nothing is playing', () => {
    state.snapshot = { ...makeSnapshot({ item: null, index: -1 }), queue: { items: [], currentIndex: -1, upNextCount: 0 } };
    renderNowPlaying();
    expect(screen.getByTestId('now-playing-title')).toHaveTextContent('Nothing playing');
    expect(screen.queryByTestId('np-transport')).toBeNull();
    expect(screen.queryByTestId('handoff-section')).toBeNull();
    // The empty state leads somewhere: Browse, and what this device played earlier.
    expect(screen.getByTestId('np-empty-browse')).toBeInTheDocument();
    expect(screen.getByTestId('played-earlier-stub')).toBeInTheDocument();
    expect(screen.queryByTestId('peek-last-on')).toBeNull();
  });

  it('holds the space of what played last while that is read', () => {
    lastPlayed.loading = true;
    state.snapshot = { ...makeSnapshot({ item: null, index: -1 }), queue: { items: [], currentIndex: -1, upNextCount: 0 } };
    try {
      renderNowPlaying();
      expect(screen.getByTestId('now-playing-title')).toHaveTextContent('Nothing playing');
      expect(screen.getByTestId('last-art-shape')).toBeInTheDocument();
      expect(screen.getByTestId('last-line-shape')).toBeInTheDocument();
    } finally { lastPlayed.loading = false; }
  });

  it('names what this device played last when nothing is playing, and opens it', () => {
    state.snapshot = { ...makeSnapshot({ item: null, index: -1 }), queue: { items: [], currentIndex: -1, upNextCount: 0 } };
    lastPlayed.row = { contentId: 'plex:9', title: 'Arrival', thumbnail: '/thumb/9' };
    try {
      renderNowPlaying();
      expect(screen.getByTestId('peek-last-on')).toHaveTextContent('Last here Arrival');
      expect(screen.getByTestId('np-last-open')).toHaveAccessibleName('Open Arrival');
    } finally {
      lastPlayed.row = null;
    }
  });

  it('keeps Played earlier off Now Playing while something plays', () => {
    renderNowPlaying();
    expect(screen.queryByTestId('played-earlier-stub')).toBeNull();
    expect(screen.queryByTestId('np-empty-browse')).toBeNull();
  });

  it('keeps the back button wired to nav pop', () => {
    renderNowPlaying();
    fireEvent.click(screen.getByTestId('now-playing-back'));
    expect(pop).toHaveBeenCalledTimes(1);
  });

  it('names the actual prior area on its visible Back control', () => {
    backDestination = 'Devices';
    renderNowPlaying();
    expect(screen.getByTestId('now-playing-back')).toHaveTextContent('Devices');
  });

  it('expands with the exact accessible control, requests focused rendering, and keeps Stop reachable', () => {
    renderNowPlaying();
    expect(screen.getByRole('button', { name: 'Expand video', exact: true })).toBeVisible();
    expect(hostClaimSpy).toHaveBeenLastCalledWith(expect.any(Object), 2, true, { forceShader: null });

    fireEvent.click(screen.getByRole('button', { name: 'Expand video', exact: true }));

    expect(screen.getByRole('button', { name: 'Shrink video', exact: true })).toBeVisible();
    expect(screen.getByTestId('now-playing-view')).toHaveClass('now-playing-view--expanded');
    expect(hostClaimSpy).toHaveBeenLastCalledWith(expect.any(Object), 2, true, { forceShader: 'focused' });
    openMore();
    expect(screen.getByRole('menuitem', { name: 'Stop', exact: true })).toBeVisible();
  });

  it.each(['Escape', 'Back'])('%s shrinks the expanded player before anything else', async (way) => {
    const leavePage = vi.fn();
    let stack;
    const Stack = () => { stack = React.useContext(DismissContext); return null; };
    render(<DismissStackProvider onBaseDismiss={leavePage}><Stack />{renderNowPlayingTree()}</DismissStackProvider>);
    // At its usual size the player is the page: there is nothing to close.
    expect(stack.closeTop(new PopStateEvent('popstate'))).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Expand video', exact: true }));
    if (way === 'Escape') fireEvent.keyDown(document.body, { key: 'Escape' });
    else act(() => { expect(stack.closeTop(new PopStateEvent('popstate'))).toEqual({ ownsHistoryEntry: false }); });
    await waitFor(() => expect(screen.getByTestId('now-playing-view')).not.toHaveClass('now-playing-view--expanded'));
    expect(leavePage).not.toHaveBeenCalled();
    expect(stack.closeTop(new PopStateEvent('popstate'))).toBeNull();
  });

  it('expanded and playing, the controls hide after 3 s without a pointer move and come back on a move', () => {
    vi.useFakeTimers();
    try {
      renderNowPlaying();
      fireEvent.click(screen.getByRole('button', { name: 'Expand video', exact: true }));
      act(() => { vi.advanceTimersByTime(3100); });
      expect(screen.getByTestId('now-playing-view')).toHaveClass('np-idle');
      fireEvent.pointerMove(screen.getByTestId('now-playing-view'));
      expect(screen.getByTestId('now-playing-view')).not.toHaveClass('np-idle');
    } finally { vi.useRealTimers(); }
  });

  it('does not use the controller media accessor as a speed control pathway', () => {
    state.mediaElement = { playbackRate: 1 };
    renderNowPlaying();
    expect(screen.getByTestId('np-rate')).toBeDisabled();
  });
});
