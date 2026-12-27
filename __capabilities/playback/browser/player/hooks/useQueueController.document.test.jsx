// A document (a magazine) has no tracks, so its queue comes back empty. The Player
// must still open it; an empty playlist must still close.
import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DaysideAPI } from '../../../../../frontend/src/lib/api.mjs';
import { useQueueController } from './useQueueController.js';

vi.mock('../../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: vi.fn() }));

const answer = (play) => DaysideAPI.mockImplementation(async (path) => {
  if (path.startsWith('api/v1/queue/')) return { items: [] };
  if (path.startsWith('api/v1/play/')) return play();
  return {};
});

describe('useQueueController: an item with an empty queue', () => {
  beforeEach(() => { DaysideAPI.mockReset(); });

  it('keeps a document open, with the page and article it was opened at', async () => {
    answer(() => ({ format: 'readable_paged' }));
    const clear = vi.fn();
    const { result } = renderHook(() => useQueueController({ play: { contentId: 'komga:book', page: 91, range: [88, 110] }, clear }));
    await waitFor(() => expect(result.current.playQueue).toHaveLength(1));
    expect(result.current.playQueue[0]).toMatchObject({ contentId: 'komga:book', page: 91, range: [88, 110] });
    expect(clear).not.toHaveBeenCalled();
  });

  it.each([
    ['is not a document', () => ({ format: 'audio' })],
    ['cannot be looked up', () => { throw new Error('offline'); }],
  ])('still closes when the item %s', async (_name, play) => {
    answer(play);
    const clear = vi.fn();
    renderHook(() => useQueueController({ play: { contentId: 'plex:empty' }, clear }));
    await waitFor(() => expect(clear).toHaveBeenCalledTimes(1));
  });

  it('treats what a screen with no player open is sent the same way: a document opens, an empty playlist closes', async () => {
    answer(() => ({ format: 'readable_paged' }));
    const clear = vi.fn();
    const { result } = renderHook(() => useQueueController({ queue: { contentId: 'komga:book', page: 91 }, clear }));
    await waitFor(() => expect(result.current.playQueue).toHaveLength(1));
    expect(result.current.playQueue[0]).toMatchObject({ contentId: 'komga:book', page: 91 });
    expect(clear).not.toHaveBeenCalled();
    answer(() => ({ format: null }));
    renderHook(() => useQueueController({ queue: { contentId: 'plex:list' }, clear }));
    await waitFor(() => expect(clear).toHaveBeenCalledTimes(1));
  });
});
