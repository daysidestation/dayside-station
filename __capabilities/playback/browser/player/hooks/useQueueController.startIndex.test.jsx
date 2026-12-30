// A book's queue comes back in its own order with startIndex (the part in
// progress). The screen plays from there; Previous still reaches earlier parts.
// A show or music answer has no startIndex and starts at its first item.
import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DaysideAPI } from '../../../../../frontend/src/lib/api.mjs';
import { useQueueController } from './useQueueController.js';

vi.mock('../../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: vi.fn() }));

const parts = [1, 2, 3, 4, 5].map((n) => ({ id: `plex:${n}`, contentId: `plex:${n}`, mediaType: 'audio', mediaUrl: `/s/${n}` }));

describe('useQueueController start of an ordered work', () => {
  it('starts at startIndex and keeps the earlier parts for Previous', async () => {
    DaysideAPI.mockResolvedValueOnce({ items: parts, startIndex: 2 });
    const { result } = renderHook(() => useQueueController({ play: { contentId: 'plex:727787' } }));
    await waitFor(() => expect(result.current.playQueue).toHaveLength(3));
    expect(result.current.playQueue.map((item) => item.contentId)).toEqual(['plex:3', 'plex:4', 'plex:5']);
    expect(result.current.queueSnapshot.items.map((item) => item.contentId)).toEqual(['plex:1', 'plex:2', 'plex:3', 'plex:4', 'plex:5']);
    expect(result.current.queueSnapshot.currentIndex).toBe(2);
    act(() => result.current.advance(-1));
    expect(result.current.playQueue[0].contentId).toBe('plex:2');
  });

  it('an answer without startIndex starts at its first item, as before', async () => {
    DaysideAPI.mockResolvedValueOnce({ items: parts });
    const { result } = renderHook(() => useQueueController({ play: { contentId: 'plex:100' } }));
    await waitFor(() => expect(result.current.playQueue).toHaveLength(5));
    expect(result.current.playQueue[0].contentId).toBe('plex:1');
  });

  it('replaceQueue honours startIndex (a play-now of a book on a running screen)', async () => {
    DaysideAPI.mockResolvedValueOnce({ items: [parts[0]] });
    const { result } = renderHook(() => useQueueController({ play: { contentId: 'plex:9' } }));
    await waitFor(() => expect(result.current.playQueue).toHaveLength(1));
    act(() => result.current.replaceQueue(parts, { startIndex: 3 }));
    expect(result.current.playQueue.map((item) => item.contentId)).toEqual(['plex:4', 'plex:5']);
    act(() => result.current.replaceQueue(parts));
    expect(result.current.playQueue).toHaveLength(5);
  });
});

// A show restarted at an episode (`queue=<show>&startItem=<episode>` on a cold
// screen URL): the queue is asked begun there, plays from it with its saved
// place, and keeps the show's later episodes after it.
describe('useQueueController: a show begun at an episode', () => {
  const show = [1, 2, 3, 4].map((n) => ({ id: `plex:${n}`, contentId: `plex:${n}`, mediaType: 'dash_video', mediaUrl: `/v/${n}`,
    resumePosition: n === 2 ? 200 : null }));

  it('asks /queue with start, starts at the episode and keeps its resume position', async () => {
    DaysideAPI.mockClear();
    DaysideAPI.mockResolvedValueOnce({ items: show, startIndex: 1 });
    const { result } = renderHook(() => useQueueController({ queue: { contentId: 'plex:59493', startItem: 'plex:2' } }));
    await waitFor(() => expect(result.current.playQueue).toHaveLength(3));
    expect(DaysideAPI.mock.calls[0][0]).toBe('api/v1/queue/plex:59493?start=plex%3A2&opens=titles');
    expect(result.current.playQueue.map((item) => item.contentId)).toEqual(['plex:2', 'plex:3', 'plex:4']);
    expect(result.current.playQueue[0].resumePosition).toBe(200);
  });

  it('shuffled: asks with both, and plays the episode first', async () => {
    DaysideAPI.mockClear();
    DaysideAPI.mockResolvedValueOnce({ items: [show[1], show[3], show[0], show[2]], startIndex: 0 });
    const { result } = renderHook(() => useQueueController({ queue: { contentId: 'plex:59493', startItem: 'plex:2', shuffle: true } }));
    await waitFor(() => expect(result.current.playQueue).toHaveLength(4));
    expect(DaysideAPI.mock.calls[0][0]).toBe('api/v1/queue/plex:59493?shuffle=true&start=plex%3A2&opens=titles');
    expect(result.current.playQueue[0].contentId).toBe('plex:2');
  });
});

// A hand-off from the phone (`queue=<course>&startItem=<lecture>&startSeconds=978&playbackRate=2`
// on a cold screen URL): the lecture starts where the phone was, at the phone's speed;
// the lectures after it start where they would.
describe('useQueueController: a hand-off position and speed', () => {
  const course = [1, 2, 3].map((n) => ({ id: `plex:${n}`, contentId: `plex:${n}`, mediaType: 'dash_video', mediaUrl: `/v/${n}` }));

  it('starts the handed-off item at the position, pins its speed, and leaves the rest', async () => {
    DaysideAPI.mockClear();
    DaysideAPI.mockResolvedValueOnce({ items: course, startIndex: 1 });
    const { result } = renderHook(() => useQueueController({
      queue: { contentId: 'plex:226458', startItem: 'plex:2', startSeconds: '978', playbackRate: '2' },
    }));
    await waitFor(() => expect(result.current.playQueue).toHaveLength(2));
    expect(result.current.playQueue[0]).toMatchObject({ contentId: 'plex:2', seconds: 978, resume: false, loadPlaybackRate: 2 });
    expect(result.current.playQueue[1].seconds).toBeUndefined();
    expect(result.current.playQueue[1].loadPlaybackRate).toBeUndefined();
  });

  it('one item handed off (play=) starts at the position too', async () => {
    DaysideAPI.mockClear();
    DaysideAPI.mockResolvedValueOnce({ items: [course[0]] });
    const { result } = renderHook(() => useQueueController({ play: { contentId: 'plex:1', startSeconds: 61.5, playbackRate: 1.5 } }));
    await waitFor(() => expect(result.current.playQueue).toHaveLength(1));
    expect(result.current.playQueue[0]).toMatchObject({ seconds: 61.5, resume: false, loadPlaybackRate: 1.5 });
  });
});
