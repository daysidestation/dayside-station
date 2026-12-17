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
});
