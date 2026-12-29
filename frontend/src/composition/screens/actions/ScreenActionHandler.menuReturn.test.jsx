// A paused episode's Up / Down opens its show or season in the screen's menu, which REPLACES the Player.
// The screen keeps the paused snapshot and puts it back (still paused) when the menu closes with nothing
// newer started; a start in between (the viewer picked something) is never overridden.
import { render, act, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { getActionBus, resetActionBus } from '../../../../../__capabilities/screen-host/browser/input/ActionBus.js';
import { ScreenOverlayProvider } from '../../../../../__capabilities/screen-host/browser/overlays/ScreenOverlayProvider.jsx';
import { useScreenOverlay } from '../../../../../__capabilities/screen-host/browser/overlays.mjs';
import { ScreenActionHandler } from './ScreenActionHandler.jsx';
import { SessionSourceProvider } from '../../../../../__capabilities/playback/browser/sessions/SessionSourceContext.jsx';
import { __resetPlayerQueueOpRegistryForTests } from '../../../../../__capabilities/playback/browser/player/lib/queueOpRegistry.js';

vi.mock('../../../../../__app_modules/media/media-library/browser/menu.mjs', () => ({ default: () => <div data-testid="menu-stack" /> }));
vi.mock('../../../../../__capabilities/playback/browser/player/Player.jsx', () => ({
  default: React.forwardRef(function MockPlayer(_props, ref) { return <div ref={ref} data-testid="player">Player</div>; }),
}));

const ITEMS = [1, 2, 3].map((n) => ({ contentId: `plex:${n}`, queueItemId: `q${n}`, format: 'video' }));

function pausedOwner() {
  const snapshot = {
    sessionId: 's', state: 'paused', currentItem: { ...ITEMS[1] }, position: 612.5,
    queue: { items: structuredClone(ITEMS), currentIndex: 1, upNextCount: 0, executionOrder: ITEMS.map((i) => i.queueItemId) },
    config: { shuffle: false, repeat: 'off', shader: null, volume: 50, playbackRate: 1 },
    meta: { ownerId: 'tv', updatedAt: 'x' },
  };
  const identity = () => ({ ownerInstanceId: 'p', playbackRevision: 1, queueRevision: 2, stopRevision: 1 });
  const view = () => ({ ...structuredClone(snapshot), meta: { ...snapshot.meta, playbackOwner: identity() } });
  return {
    ownerId: 'tv', getActionOwner: identity, getBareSnapshot: view, getSnapshot: view,
    capture: () => ({ snapshot: view(), identity: identity() }),
    applyQueue: vi.fn(() => ({ ok: true })), adopt: vi.fn(() => ({ ok: true })),
  };
}

let overlay;
function Probe() { overlay = useScreenOverlay(); return null; }

function setup(source) {
  return render(
    <ScreenOverlayProvider>
      <SessionSourceProvider source={source}>
        <ScreenActionHandler />
        <Probe />
      </SessionSourceProvider>
    </ScreenOverlayProvider>,
  );
}

describe('ScreenActionHandler: a menu opened from a paused episode puts it back', () => {
  beforeEach(() => { resetActionBus(); __resetPlayerQueueOpRegistryForTests(); window.localStorage.clear(); });

  it('restores the paused episode, still paused at the same position, when the menu closes', async () => {
    const source = pausedOwner();
    const view = setup(source);
    act(() => getActionBus().emit('menu:open', { menuId: 'plex:900', returnToPaused: true }));
    await waitFor(() => expect(view.queryByTestId('menu-stack')).not.toBeNull());
    expect(source.adopt).not.toHaveBeenCalled();
    act(() => overlay.dismissOverlay());
    await waitFor(() => expect(source.adopt).toHaveBeenCalledTimes(1));
    const [restored, options] = source.adopt.mock.calls[0];
    expect(options.autoplay).toBe(false);
    expect(restored.currentItem.contentId).toBe('plex:2');
    expect(restored.position).toBe(612.5);
    expect(restored.queue.items).toHaveLength(3);
  });

  it('does not override a start that happened while the menu was up', async () => {
    const source = pausedOwner();
    const view = setup(source);
    act(() => getActionBus().emit('menu:open', { menuId: 'plex:900', returnToPaused: true }));
    await waitFor(() => expect(view.queryByTestId('menu-stack')).not.toBeNull());
    act(() => getActionBus().emit('media:play', { contentId: 'plex:77' }));
    act(() => overlay.dismissOverlay());
    await new Promise((r) => setTimeout(r, 150));
    expect(source.adopt).not.toHaveBeenCalled();
  });

  it('a menu opened any other way is left alone', async () => {
    const source = pausedOwner();
    const view = setup(source);
    act(() => getActionBus().emit('menu:open', { menuId: 'plex:900' }));
    await waitFor(() => expect(view.queryByTestId('menu-stack')).not.toBeNull());
    act(() => overlay.dismissOverlay());
    await new Promise((r) => setTimeout(r, 150));
    expect(source.adopt).not.toHaveBeenCalled();
  });
});
