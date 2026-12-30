import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { useUrlCommand } from "./useUrlCommand.js";
import { setSessionUser } from '@/lib/auth.js';
import { createLocalSessionController } from '../session/LocalSessionController.js';

// A deep link is a play picked by following it.
const LINK = { surface: 'media', initiation: 'picked', entry: { point: 'link', section: null, position: null } };

/** The app opened at an address. */
function follow(controller, address, state = null, { recordLocal, ...options } = {}) {
  window.history.replaceState(state, '', address.startsWith('/') ? address : `/library${address}`);
  return renderHook(() => useUrlCommand(controller, { recordLocal }), options);
}

function makeController() {
  const heard = new Set();
  let snapshot = { state: 'idle', currentItem: null, queue: { items: [] } };
  return {
    getSnapshot: () => snapshot,
    subscribe: (fn) => { heard.add(fn); return () => heard.delete(fn); },
    /** What the player says next. */
    tell: (next) => { snapshot = { queue: { items: [] }, ...next }; for (const fn of [...heard]) fn(snapshot); },
    queue: { playNow: vi.fn(), add: vi.fn() },
    config: { setShuffle: vi.fn(), setShader: vi.fn(), setVolume: vi.fn() },
  };
}

describe('useUrlCommand', () => {
  it('invokes queue.playNow for ?play=<contentId>', () => {
    const ctl = makeController();
    follow(ctl, '?play=plex-main:12345');
    expect(ctl.queue.playNow).toHaveBeenCalledWith({ contentId: 'plex-main:12345', playContext: LINK }, { clearRest: true });
  });

  it('invokes queue.add for ?queue=<contentId>', () => {
    const ctl = makeController();
    follow(ctl, '?queue=plex:555');
    expect(ctl.queue.add).toHaveBeenCalledWith({ contentId: 'plex:555', playContext: LINK });
  });

  it('applies ?shuffle=1, ?shader=dark, ?volume=0.5 as config patches', () => {
    const ctl = makeController();
    follow(ctl, '?queue=plex:1&shuffle=1&shader=dark&volume=0.5');
    expect(ctl.config.setShuffle).toHaveBeenCalledWith(true);
    expect(ctl.config.setShader).toHaveBeenCalledWith('dark');
    expect(ctl.config.setVolume).toHaveBeenCalledWith(50); // 0.5 * 100
  });

  it('takes the command out of the address, and keeps the rest of it and what the entry remembers', () => {
    follow(makeController(), '/library/item/plex:1?play=plex:1&volume=0.5&maxResolution=720&from=phone#top', { idx: 3 });
    expect(location.pathname + location.search + location.hash).toBe('/library/item/plex:1?from=phone#top');
    expect(history.state).toEqual({ idx: 3 });
  });

  it('runs once however often the app is drawn, and again when the link is followed again', () => {
    const ctl = makeController();
    const { rerender, unmount } = follow(ctl, '?queue=plex:42', null, { wrapper: React.StrictMode });
    rerender();
    unmount();
    renderHook(() => useUrlCommand(ctl));
    expect(ctl.queue.add).toHaveBeenCalledTimes(1);
    follow(ctl, '?queue=plex:42');
    expect(ctl.queue.add).toHaveBeenCalledTimes(2);
  });

  it('a reload or Back to an entry from before commands left the address plays nothing', () => {
    const ctl = makeController();
    follow(ctl, '?play=plex:1', { mediaNavStack: [{ view: 'today', params: {} }] });
    expect(ctl.queue.playNow).not.toHaveBeenCalled();
    expect(location.search).toBe('');
  });

  describe('refused because the phone is not signed in', () => {
    const signInNeeded = () => window.dispatchEvent(new Event('dayside:phone-sign-in-needed'));
    const PLAY = [{ contentId: 'plex:1', maxResolution: '720', playContext: LINK }, { clearRest: true }];
    const as = (sub) => setSessionUser(sub ? { sub } : null);
    beforeEach(() => { sessionStorage.clear(); as(null); vi.useFakeTimers({ toFake: ['Date'] }); });
    afterEach(() => { as(null); vi.useRealTimers(); });

    /** The link was followed; `then` is what happens before the page goes away. */
    const leave = (then) => {
      const ctl = makeController();
      const { unmount } = follow(ctl, '?play=plex:1&maxResolution=720');
      then(ctl);
      unmount();
      window.history.replaceState({ mediaNavStack: [{ view: 'today', params: {} }] }, '', '/library');
    };
    /** The page loaded again, with this person signed in: what it played. */
    const again = (sub) => {
      as(sub);
      const ctl = makeController();
      renderHook(() => useUrlCommand(ctl)).unmount();
      return ctl.queue.playNow.mock.calls;
    };

    it('runs after the sign-in, once', () => {
      leave(signInNeeded);
      expect(again('ada')).toEqual([PLAY]);
      expect(again('ada')).toEqual([]);
    });

    it('waits while nobody has signed in yet, and is given up after a few minutes', () => {
      leave(signInNeeded);
      expect(again(null)).toEqual([]);
      expect(again('ada')).toEqual([PLAY]);
      leave(signInNeeded);
      vi.advanceTimersByTime(6 * 60_000);
      expect(again('ada')).toEqual([]);
      expect(sessionStorage.length).toBe(0);
    });

    it('is not kept once it started', () => {
      leave((ctl) => { ctl.tell({ state: 'loading', currentItem: { contentId: 'plex:1' } }); ctl.tell({ state: 'playing', currentItem: { contentId: 'plex:1' } }); signInNeeded(); });
      expect(again('ada')).toEqual([]);
    });

    it.each([
      ['stopped', { state: 'idle', currentItem: null }],
      ['replaced by something else', { state: 'loading', currentItem: { contentId: 'plex:2' } }],
      ['given up for another reason', { state: 'error', currentItem: { contentId: 'plex:1' } }],
    ])('is not kept once it was %s', (_how, snapshot) => {
      leave((ctl) => { ctl.tell({ state: 'loading', currentItem: { contentId: 'plex:1' } }); ctl.tell(snapshot); signInNeeded(); });
      expect(again('ada')).toEqual([]);
    });

    it('one that only adds to the queue is done when it is in it', () => {
      const ctl = makeController();
      const { unmount } = follow(ctl, '?queue=plex:7');
      ctl.tell({ state: 'idle', currentItem: null, queue: { items: [{ contentId: 'plex:7' }] } });
      signInNeeded();
      unmount();
      expect(sessionStorage.length).toBe(0);
    });

    it('goes to the person whose sign-in ran out, and to nobody else, then or later', () => {
      as('ada');
      leave(signInNeeded);
      expect(again('ada')).toEqual([PLAY]);
      as('ada');
      leave(signInNeeded);
      expect(again('bob')).toEqual([]);
      expect(again('ada')).toEqual([]);
    });

    it('is not kept when nobody asked for a sign-in', () => {
      leave(() => {});
      expect(again('ada')).toEqual([]);
    });

    it('gives way to a link followed since', () => {
      leave(signInNeeded);
      const ctl = makeController();
      follow(ctl, '?play=plex:2').unmount();
      expect(ctl.queue.playNow).toHaveBeenCalledExactlyOnceWith({ contentId: 'plex:2', playContext: LINK }, { clearRest: true });
      window.history.replaceState(null, '', '/library');
      expect(again('ada')).toEqual([]);
    });
  });

  it('a command that cannot run says so, and Retry runs it as it can', () => {
    const ctl = makeController();
    const recordLocal = vi.fn();
    follow(ctl, '?play=plex:1&maxResolution=enormous', null, { recordLocal });
    expect(ctl.queue.playNow).not.toHaveBeenCalled();
    expect(recordLocal).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'play', phase: 'failed', item: { contentId: 'plex:1', title: null }, command: { kind: 'playNow', item: { contentId: 'plex:1', title: null } },
    }));
    expect(location.search).toBe('');
  });

  it('rejects remote-dispatch params silently (device=...)', () => {
    const ctl = makeController();
    follow(ctl, '?play=plex:1&device=livingroom-tv');
    expect(ctl.queue.playNow).toHaveBeenCalled(); // play still honored
  });

  it('does nothing when search is empty', () => {
    const ctl = makeController();
    follow(ctl, '');
    expect(ctl.queue.playNow).not.toHaveBeenCalled();
    expect(ctl.queue.add).not.toHaveBeenCalled();
  });
});

describe('a link that plays shuffled', () => {
  const lesson = { terms: { kind: 'course', unit: 'lesson', inOrder: true } };
  const song = { terms: { kind: 'music', unit: 'track', inOrder: false } };
  const rows = (words) => [1, 2, 3].map((n) => ({ id: `plex:${n}`, title: `Part ${n}`, itemType: 'leaf', ...words }));
  const open = (search, items) => {
    const fetchImpl = vi.fn(async () => ({ ok: true, json: async () => ({ items }) }));
    const controller = createLocalSessionController({ clientId: 'c1', fetchImpl });
    follow(controller, search);
    const queued = () => controller.getSnapshot().queue.items.map((item) => item.contentId);
    return { controller, queued };
  };
  beforeEach(() => { vi.spyOn(Math, 'random').mockReturnValue(0); });
  afterEach(() => { vi.restoreAllMocks(); });

  it('sends one shuffle item action, and patches no config itself', () => {
    const controller = { ...makeController(), execute: vi.fn(() => ({ ok: true })) };
    follow(controller, '?play=plex:9&shuffle=1&maxResolution=720');
    expect(controller.execute).toHaveBeenCalledTimes(1);
    expect(controller.execute.mock.calls[0][0]).toMatchObject({
      kind: 'shuffle', clearRest: true, item: { contentId: 'plex:9', maxResolution: '720', playContext: LINK },
    });
    expect(controller.config.setShuffle).not.toHaveBeenCalled();
    expect(controller.queue.playNow).not.toHaveBeenCalled();
  });
  it('plays a course in its order, shuffle off', async () => {
    const { controller, queued } = open('?play=plex:9&shuffle=1', rows(lesson));
    await waitFor(() => expect(queued()).toEqual(['plex:1', 'plex:2', 'plex:3']));
    expect(controller.getSnapshot().config.shuffle).toBe(false);
  });
  it('shuffles an album, shuffle on, with the shader and volume of the link', async () => {
    const { controller, queued } = open('?play=plex:9&shuffle=1&shader=dark&volume=0.3', rows(song));
    await waitFor(() => expect(queued()).toHaveLength(3));
    expect(queued()).not.toEqual(['plex:1', 'plex:2', 'plex:3']);
    expect(controller.getSnapshot().config).toMatchObject({ shuffle: true, shader: 'dark', volume: 30 });
  });
  it('plays a single item, which lists nothing, as it is', async () => {
    const { controller, queued } = open('?play=plex:9&shuffle=1', []);
    await waitFor(() => expect(queued()).toEqual(['plex:9']));
    expect(controller.getSnapshot().config.shuffle).toBe(true);
  });
  it('keeps what ?queue= appends after what it plays', async () => {
    const { queued } = open('?play=plex:9&shuffle=1&queue=plex:50', rows(lesson));
    await waitFor(() => expect(queued()).toEqual(['plex:1', 'plex:2', 'plex:3', 'plex:50']));
  });
});

it('keeps quality fields in Media deep links', () => {
  const first = makeController();
  const { unmount } = follow(first, '?play=plex:42&maxResolution=720&maxVideoBitrate=4000&transcode=force&adaptive=false');
  expect(first.queue.playNow).toHaveBeenCalledWith({ contentId: 'plex:42', maxResolution: '720', maxVideoBitrate: 4000, transcode: 'force', adaptive: false, playContext: LINK }, { clearRest: true });
  unmount();
  const second = makeController();
  follow(second, '?play=plex:42&maxResolution=480');
  expect(second.queue.playNow).toHaveBeenCalledWith({ contentId: 'plex:42', maxResolution: '480', playContext: LINK }, { clearRest: true });
});

// A clip query must not be expanded by the session's container path, which
// lists children through `/list` and keeps only their ids: the session holds
// the query as one item, and the Player resolves it through `/queue`, where
// each clip keeps its window (see useQueueController's clip-query spec).
it('queues a saved query by id, as a collection the session expands into its clips', async () => {
  const { isContainerInput } = await import('../session/containerExpansion.js');
  const controller = makeController();
  follow(controller, '?queue=query:winter-songs&shuffle=1');
  expect(controller.queue.add).toHaveBeenCalledWith({ contentId: 'query:winter-songs', playContext: LINK });
  expect(isContainerInput(controller.queue.add.mock.calls[0][0])).toBe(true);
});
