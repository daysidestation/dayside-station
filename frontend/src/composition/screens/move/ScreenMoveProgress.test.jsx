// Move in progress on a screen (the phone's Move, 2026-12-11 office TV → tablet):
// the receiving screen covers itself with the move card in the tick the command
// arrives, before any fetch, takes the old media's sound off, and fades into the
// new item on its first decoded frame; the sending screen says where it went and
// goes Home once the target's start status names the move.
import React from 'react';
import { render, act, cleanup, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { getActionBus, resetActionBus } from '../../../../../__capabilities/screen-host/browser/input/ActionBus.js';
import { ScreenOverlayProvider } from '../../../../../__capabilities/screen-host/browser/overlays/ScreenOverlayProvider.jsx';
import { MenuNavigationProvider } from '../../../../../__capabilities/screen-host/browser/menu-context.mjs';
import { getPlayerQueueOpRegistry } from '../../../../../__capabilities/playback/browser/contracts.mjs';
import { __resetPlayerQueueOpRegistryForTests } from '../../../../../__capabilities/playback/browser/player/lib/queueOpRegistry.js';
import { ScreenActionHandler } from '../actions/ScreenActionHandler.jsx';
import { ScreenMoveProgress, MOVE_WATCH_MS, FADE_MS } from './ScreenMoveProgress.jsx';
import { resetMoveProgress, getMoveState, isMoveCommand, deviceLabel } from './moveProgress.js';

const logs = vi.hoisted(() => []);
vi.mock('../../../lib/logging/Logger.js', () => {
  const make = () => {
    const log = (level) => (event, data) => logs.push({ level, event, data });
    const logger = { debug: log('debug'), info: log('info'), warn: log('warn'), error: log('error'), sampled: log('sampled') };
    logger.child = () => logger;
    return logger;
  };
  return { default: () => make(), getLogger: () => make() };
});

const fetched = vi.hoisted(() => ({ listener: null }));
vi.mock('../../../../../__capabilities/playback/browser/contracts.mjs', async (importOriginal) => ({
  ...(await importOriginal()),
  onMediaInfoFetched: (listener) => { fetched.listener = listener; return () => { fetched.listener = null; }; },
}));

vi.mock('../../../../../__app_modules/media/media-library/browser/menu.mjs', () => ({
  default: () => <div data-testid="menu-stack">MenuStack</div>,
}));
vi.mock('../../../../../__capabilities/playback/browser/player/Player.jsx', () => ({
  default: React.forwardRef(function MockPlayer(_props, ref) {
    return <div ref={ref} data-testid="player">Player</div>;
  }),
}));

function fakeWs() {
  const subs = new Map();
  return {
    subscribeTopic: vi.fn((topic, cb) => { subs.set(topic, cb); return () => subs.delete(topic); }),
    deliver: (topic, msg) => subs.get(topic)?.({ topic, ...msg }),
    has: (topic) => subs.has(topic),
  };
}

function Screen({ ws }) {
  return (
    <MenuNavigationProvider>
      <ScreenOverlayProvider>
        <ScreenActionHandler deviceId="tablet" />
        <ScreenMoveProgress ws={ws} />
      </ScreenOverlayProvider>
    </MenuNavigationProvider>
  );
}

/** A <video> whose playback the test drives. */
function video({ playing = true, time = 0, src = '/old.mp4' } = {}) {
  const el = document.createElement('video');
  el.setAttribute('src', src);
  const state = { playing, time };
  Object.defineProperty(el, 'paused', { configurable: true, get: () => !state.playing });
  Object.defineProperty(el, 'readyState', { configurable: true, get: () => (state.playing ? 4 : 0) });
  Object.defineProperty(el, 'currentTime', { configurable: true, get: () => state.time, set: (v) => { state.time = v; } });
  document.body.appendChild(el);
  return { el, state };
}

const MOVE = {
  op: 'play-now', contentId: 'youtube:V-pMq-Grr0A', startSeconds: '1426.3', playbackRate: '2',
  moveId: 'mv-42', moveFrom: 'office-tv', title: 'Christmas Devotional', thumbnail: '/api/v1/display/youtube:V-pMq-Grr0A',
  origin: { kind: 'device', id: 'fleet:phone' }, commandId: 'cmd-1',
};
const logged = (event) => logs.filter(l => l.event === event).map(l => l.data);
const card = () => document.querySelector('[data-testid="screen-move-card"]');
const tick = (ms = MOVE_WATCH_MS) => act(() => { vi.advanceTimersByTime(ms); });

describe('the receiving screen', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetActionBus(); __resetPlayerQueueOpRegistryForTests(); resetMoveProgress();
    logs.length = 0; fetched.listener = null;
  });
  afterEach(() => { cleanup(); vi.useRealTimers(); document.body.innerHTML = ''; });

  it('shows the move card in the tick the command arrives, before the Player is even asked', () => {
    render(<Screen ws={fakeWs()} />);
    let cardWhenAsked = 'not asked';
    getPlayerQueueOpRegistry().register((payload) => { cardWhenAsked = getMoveState()?.moveId ?? null; expect(payload.moveId).toBe('mv-42'); });
    act(() => { getActionBus().emit('media:queue-op', MOVE); });
    expect(cardWhenAsked).toBe('mv-42');
    expect(card()).toBeTruthy();
    expect(card().textContent).toContain('Christmas Devotional');
    expect(card().textContent).toContain('Moving from Office TV');
    expect(card().querySelector('.screen-move-card__bar')).toBeTruthy();
    expect(card().querySelector('.screen-move-card__backdrop').style.backgroundImage).toContain('/api/v1/display/youtube:V-pMq-Grr0A');
    expect(logged('move.received')[0]).toMatchObject({ moveId: 'mv-42', contentId: 'youtube:V-pMq-Grr0A', from: 'office-tv', origin: 'fleet:phone' });
  });

  it('says where in the item it picks up, and marks the place once the length is known', () => {
    render(<Screen ws={fakeWs()} />);
    getPlayerQueueOpRegistry().register(() => {});
    act(() => { getActionBus().emit('media:queue-op', { ...MOVE, startSeconds: '1426.3' }); });
    expect(card().querySelector('[data-testid="screen-move-timeline"]').textContent).toBe('Resuming at 23:46');
    expect(card().querySelector('.screen-move-card__track')).toBeNull();
    // The new item's player reports its length: the card gets its bar and its end.
    const incoming = video({ playing: false, src: '/new.mp4' });
    Object.defineProperty(incoming.el, 'duration', { configurable: true, get: () => 5946 });
    tick();
    expect(card().querySelector('[data-testid="screen-move-timeline"]').textContent).toBe('Resuming at 23:46 of 1:39:06');
    expect(card().querySelector('.screen-move-card__track > span').style.width).toMatch(/^23\.9/);
  });

  it('a move from the very top has no timeline', () => {
    render(<Screen ws={fakeWs()} />);
    getPlayerQueueOpRegistry().register(() => {});
    act(() => { getActionBus().emit('media:queue-op', { ...MOVE, startSeconds: '0' }); });
    expect(card().querySelector('[data-testid="screen-move-timeline"]')).toBeNull();
  });

  it('with nothing to show of the item, the card is the kind glyph on dark', () => {
    render(<Screen ws={fakeWs()} />);
    act(() => { getActionBus().emit('media:queue-op', { ...MOVE, title: undefined, thumbnail: undefined }); });
    expect(card().querySelector('.screen-move-card__plain svg')).toBeTruthy();
    expect(card().querySelector('.screen-move-card__backdrop')).toBeNull();
  });

  it('a game with no picture has a glyph of its own, not the video one', () => {
    render(<Screen ws={fakeWs()} />);
    getPlayerQueueOpRegistry().register(() => {});
    act(() => { getActionBus().emit('media:queue-op', { ...MOVE, title: undefined, thumbnail: undefined, format: 'game' }); });
    const glyph = card().querySelector('.screen-move-card__plain svg');
    expect(glyph).toBeTruthy();
    // The video glyph is a frame with a play arrow.
    expect(glyph.innerHTML).not.toContain('M20 17l11 7-11 7z');
  });

  it('on an idle screen the card covers the fresh Player while it starts', () => {
    const view = render(<Screen ws={fakeWs()} />);
    act(() => { getActionBus().emit('media:queue-op', MOVE); });
    expect(view.getByTestId('player')).toBeTruthy();
    expect(card()).toBeTruthy();
  });

  it('takes the old media\'s sound at once and logs when it has left the page', () => {
    render(<Screen ws={fakeWs()} />);
    const old = video();
    getPlayerQueueOpRegistry().register(() => {});
    act(() => { getActionBus().emit('media:queue-op', MOVE); });
    expect(old.el.muted).toBe(true);
    expect(logged('move.old-cleared')).toEqual([]);
    old.el.remove(); // the Player's swap unmounts it
    tick();
    expect(logged('move.old-cleared')).toEqual([expect.objectContaining({ moveId: 'mv-42', count: 1, remaining: 0 })]);
    expect(Number.isFinite(logged('move.old-cleared')[0].ms)).toBe(true);
  });

  it('logs the fetch, then fades on the first decoded frame (playing and time moving), then goes', () => {
    render(<Screen ws={fakeWs()} />);
    getPlayerQueueOpRegistry().register(() => {});
    act(() => { getActionBus().emit('media:queue-op', MOVE); });
    act(() => { fetched.listener({ contentId: 'youtube:V-pMq-Grr0A', ok: true }); });
    expect(logged('move.fetch-done')).toEqual([expect.objectContaining({ moveId: 'mv-42', contentId: 'youtube:V-pMq-Grr0A' })]);

    const next = video({ playing: false, time: 1426.3, src: '/api/v1/proxy/stream?x' });
    tick(); tick();
    expect(card().dataset.phase).toBe('covering');
    next.state.playing = true; // `playing`, but no frame has advanced yet
    tick();
    expect(card().dataset.phase).toBe('covering');
    next.state.time = 1426.5;
    tick();
    expect(card().dataset.phase).toBe('revealing');
    expect(card().className).toContain('screen-move-card--revealing');
    expect(logged('move.first-frame')).toEqual([expect.objectContaining({ moveId: 'mv-42' })]);
    tick(FADE_MS);
    expect(card()).toBeNull();
  });

  it('a hand-off with no move id still gets the card; the screen\'s own start or an Add does not', () => {
    render(<Screen ws={fakeWs()} />);
    getPlayerQueueOpRegistry().register(() => {});
    act(() => { getActionBus().emit('media:queue-op', { op: 'play-now', contentId: 'plex:1', startSeconds: 5, origin: { kind: 'device', id: 'fleet:tablet' } }); });
    expect(card()).toBeNull();
    act(() => { getActionBus().emit('media:queue-op', { op: 'add', contentId: 'plex:1', moveId: 'mv', appliedAs: 'add' }); });
    expect(card()).toBeNull();
    act(() => { getActionBus().emit('media:queue-op', { op: 'play-now', contentId: 'plex:2', startSeconds: 5, origin: { kind: 'device', id: 'fleet:phone' }, commandId: 'c9' }); });
    expect(card()).toBeTruthy();
    expect(card().textContent).toContain('Moving here');
    expect(logged('move.received')[0].moveId).toBe('handoff-c9');
  });

  it('Home ends the card', () => {
    render(<Screen ws={fakeWs()} />);
    getPlayerQueueOpRegistry().register(() => {});
    act(() => { getActionBus().emit('media:queue-op', MOVE); });
    act(() => { getActionBus().emit('home', {}); });
    expect(card()).toBeNull();
    expect(logged('move.abandoned')).toEqual([expect.objectContaining({ moveId: 'mv-42', reason: 'home' })]);
  });
});

describe('the sending screen', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetActionBus(); __resetPlayerQueueOpRegistryForTests(); resetMoveProgress();
    logs.length = 0;
  });
  afterEach(() => { cleanup(); vi.useRealTimers(); document.body.innerHTML = ''; });

  const note = () => document.querySelector('[data-testid="screen-move-sending"]');

  it('says where it went over the paused frame, then goes Home when the target starts', async () => {
    const ws = fakeWs();
    render(<Screen ws={ws} />);
    const ops = [];
    getPlayerQueueOpRegistry().register((payload) => ops.push(payload.op));
    const homes = [];
    getActionBus().subscribe('home', (payload) => homes.push(payload));

    act(() => { getActionBus().emit('media:playback', { command: 'pause', commandId: 'p1', moveId: 'mv-42', moveTo: 'tablet', moveToName: 'Tablet' }); });
    expect(ops).toEqual(['pause']);
    expect(note().textContent).toBe('Playing on Tablet');
    expect(logged('move.source-paused')).toEqual([expect.objectContaining({ moveId: 'mv-42', to: 'tablet' })]);
    expect(ws.has('device-start:tablet')).toBe(true);

    // Another move's news, and this move still starting, change nothing.
    act(() => { ws.deliver('device-start:tablet', { phase: 'started', moveId: 'mv-other' }); });
    act(() => { ws.deliver('device-start:tablet', { phase: 'delivered', moveId: 'mv-42' }); });
    expect(note()).toBeTruthy();
    expect(homes).toEqual([]);

    act(() => { ws.deliver('device-start:tablet', { phase: 'started', moveId: 'mv-42' }); });
    expect(note()).toBeNull();
    expect(homes).toEqual([{ reason: 'move' }]);
    expect(logged('move.source-released')).toEqual([expect.objectContaining({ moveId: 'mv-42', via: 'device-start', to: 'tablet' })]);
    vi.useRealTimers();
    await waitFor(() => expect(logged('screen.home')).toEqual([expect.objectContaining({ reason: 'move', stopped: 'root' })]));
  });

  it('a target that failed is said, and the screen stays paused', () => {
    const ws = fakeWs();
    render(<Screen ws={ws} />);
    getPlayerQueueOpRegistry().register(() => {});
    act(() => { getActionBus().emit('media:playback', { command: 'pause', moveId: 'mv-42', moveTo: 'tablet' }); });
    act(() => { ws.deliver('device-start:tablet', { phase: 'failed', moveId: 'mv-42', error: 'The screen did not confirm playback' }); });
    expect(note().textContent).toBe('Didn’t start on Tablet');
    expect(logged('move.target-failed')).toHaveLength(1);
  });

  it('a pause with no move id is only a pause', () => {
    render(<Screen ws={fakeWs()} />);
    getPlayerQueueOpRegistry().register(() => {});
    act(() => { getActionBus().emit('media:playback', { command: 'pause' }); });
    expect(note()).toBeNull();
  });

  it('pressing Play here ends the move on this screen', () => {
    render(<Screen ws={fakeWs()} />);
    getPlayerQueueOpRegistry().register(() => {});
    const el = video({ playing: false });
    act(() => { getActionBus().emit('media:playback', { command: 'pause', moveId: 'mv-42', moveTo: 'tablet' }); });
    el.state.playing = true;
    tick(MOVE_WATCH_MS * 5 * 3);
    expect(note()).toBeNull();
    expect(logged('move.abandoned')).toEqual([expect.objectContaining({ reason: 'resumed', role: 'sending' })]);
  });
});

describe('the sending screen, player closed by hand', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetActionBus(); __resetPlayerQueueOpRegistryForTests(); resetMoveProgress();
    logs.length = 0;
  });
  afterEach(() => { cleanup(); vi.useRealTimers(); document.body.innerHTML = ''; });

  it('Back that closes the player takes the note with it', () => {
    render(<Screen ws={fakeWs()} />);
    getPlayerQueueOpRegistry().register(() => {});
    const el = video({ playing: false });
    act(() => { getActionBus().emit('media:playback', { command: 'pause', moveId: 'mv-42', moveTo: 'tablet' }); });
    el.el.remove();
    tick(MOVE_WATCH_MS * 5 * 3);
    expect(document.querySelector('[data-testid="screen-move-sending"]')).toBeNull();
    expect(logged('move.abandoned')).toEqual([expect.objectContaining({ reason: 'player-closed' })]);
  });
});

describe('move helpers', () => {
  it('names a device from its id when no name came with the command', () => {
    expect(deviceLabel('office-tv')).toBe('Office TV');
    expect(deviceLabel('fleet:livingroom-tv')).toBe('Livingroom TV');
    expect(deviceLabel('tablet', 'Kids tablet')).toBe('Kids tablet');
  });

  it('a start position counts as a hand-off only from another device', () => {
    expect(isMoveCommand({ op: 'play-now', startSeconds: 3, origin: { kind: 'device', id: 'fleet:phone' } }, 'tablet')).toBe(true);
    expect(isMoveCommand({ op: 'play-now', startSeconds: 3, origin: { kind: 'routine' } }, 'tablet')).toBe(false);
    expect(isMoveCommand({ op: 'play-now', startSeconds: 3 }, 'tablet')).toBe(false);
    expect(isMoveCommand({ op: 'play-next', moveId: 'mv' }, 'tablet')).toBe(false);
  });
});
