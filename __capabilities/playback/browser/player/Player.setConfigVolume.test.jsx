// A remote volume is the screen's sound mix (audio mix, plan Task 12), never the
// Player's own level: `set-config volume` no longer writes the owner volume, or a
// source bound to the mix would be scaled twice. Item volume stays (setVolume).
import React, { createRef } from 'react';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { __resetPlayerQueueOpRegistryForTests, getPlayerQueueOpRegistry } from './lib/queueOpRegistry.js';

vi.mock('./components/SinglePlayer.jsx', () => ({
  SinglePlayer: ({ contentId }) => <div data-testid="single-player" data-content-id={contentId} />,
}));
vi.mock('../../../../frontend/src/lib/api.mjs', () => ({
  DaysideAPI: vi.fn(async (path) => {
    const contentId = String(path).split('?')[0].replace(/^api\/v1\/play\//, '');
    return { contentId, id: contentId, title: contentId, mediaUrl: `/stream/${contentId}` };
  }),
}));

import Player from './Player.jsx';

describe('Player set-config volume', () => {
  beforeEach(() => __resetPlayerQueueOpRegistryForTests());
  afterEach(() => cleanup());

  it('leaves the owner volume alone (the mix owns the screen\'s volume)', async () => {
    const ref = createRef();
    render(<Player ref={ref} queue={[{ contentId: 'plex:1' }]} />);
    await waitFor(() => expect(screen.getByTestId('single-player').dataset.contentId).toBe('plex:1'));
    const before = ref.current.getVolume();
    await act(async () => {
      getPlayerQueueOpRegistry().dispatch({ op: 'set-config', setting: 'volume', value: 20, commandId: 'v-1' });
      await Promise.resolve();
    });
    expect(ref.current.getVolume()).toBe(before);
    await act(async () => { ref.current.setVolume(0.3); });
    expect(ref.current.getVolume()).toBe(0.3);
  });

  it.each([
    ['takes the volume of what moves here', 'plex:2', { volume: 20 }, 0.2],
    // Its own for an item it has not played before is full: the screen's master sets how loud that is.
    ['keeps its own when that volume was never read', 'plex:3', { volume: 50, volumeKnown: false }, 1],
  ])('%s', async (_name, contentId, volume, expected) => {
    const ref = createRef();
    render(<Player ref={ref} queue={[{ contentId: 'plex:1' }]} />);
    await waitFor(() => expect(screen.getByTestId('single-player').dataset.contentId).toBe('plex:1'));
    await act(async () => { ref.current.setVolume(0.3); });
    const item = { queueItemId: `entry-${contentId}`, contentId, format: 'video', title: 'Two' };
    await act(async () => {
      expect(ref.current.adoptSessionSnapshot({
        sessionId: 'moved', state: 'playing', currentItem: item, position: 12,
        queue: { items: [item], currentIndex: 0, upNextCount: 0 },
        config: { shuffle: false, repeat: 'off', shader: null, playbackRate: 1, ...volume },
        meta: { ownerId: 'den', updatedAt: '2026-01-01T00:00:00.000Z' },
      })).toEqual({ ok: true });
    });
    await waitFor(() => expect(screen.getByTestId('single-player').dataset.contentId).toBe(contentId));
    expect(ref.current.getVolume()).toBe(expected);
  });
});
