// A device load (`/device/:id/load?play=<container>`) reaching a Player that is
// already running arrives as a play-now with NO clearRest: the sender left the
// choice to the screen. A cold screen queues the whole container (ScreenActionHandler
// mounts the Player with `queue:`), so a warm one must too. Before 2026-12-02 the
// warm Player asked /play for one pick instead: for a surround-segments query that
// pick is a bare clip (no `segment` window, no `surround`), so the living-room TV
// played a whole 98-minute concert with no frame under the container's id.
import React, { createRef } from 'react';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { __resetPlayerQueueOpRegistryForTests, getPlayerQueueOpRegistry } from './lib/queueOpRegistry.js';

vi.mock('./components/SinglePlayer.jsx', () => ({
  SinglePlayer: ({ contentId }) => <div data-testid="single-player" data-content-id={contentId} />,
}));

const HALL = { id: 'christmas-hall', timeline: { parts: [{ contentId: 'plex:619001', index: 0 }] } };
const clip = (n, start, end) => ({
  id: `plex:619001#${n}`, contentId: 'plex:619001', title: `Song ${n}`, mediaType: 'video',
  segment: { start, end }, surround: HALL, surroundPart: 0,
});

vi.mock('../../../../frontend/src/lib/api.mjs', () => ({
  DaysideAPI: vi.fn(async (path) => {
    const [bare, qs = ''] = String(path).split('?');
    if (bare === 'api/v1/queue/query:tabernacle-songs') {
      return { items: [clip(7, 1452.7, 1685), clip(3, 300, 500)], shuffled: qs.includes('shuffle=true') };
    }
    // /play of the container: one pick, stripped of its window and frame.
    if (bare === 'api/v1/play/query:tabernacle-songs') {
      return { id: 'plex:619001#7', title: 'Song 7', mediaUrl: '/stream/619001', duration: 5889 };
    }
    // A show begun at an episode (startItem): the show's order, startIndex at it.
    if (bare === 'api/v1/queue/plex:59493') {
      const episodes = [1, 2, 3].map((n) => ({ id: `plex:${n}`, contentId: `plex:${n}`, title: `Episode ${n}`, mediaType: 'dash_video',
        mediaUrl: `/v/${n}`, resumePosition: n === 2 ? 200 : null, showId: 'plex:59493', seasonId: 'plex:59494' }));
      return { items: episodes, startIndex: 1 };
    }
    // A lecture course handed off from the phone mid-lecture.
    if (bare === 'api/v1/queue/plex:226458') {
      const lectures = [1, 2, 3].map((n) => ({ id: `plex:70${n}`, contentId: `plex:70${n}`, title: `Lecture ${n}`, mediaType: 'dash_video',
        mediaUrl: `/v/70${n}`, showId: 'plex:226458' }));
      return { items: lectures, startIndex: 1 };
    }
    // Titles to look at: the first is opened, the others when their turn comes.
    if (bare === 'api/v1/queue/query:shelf') {
      return { items: [{ id: 'plex:81', contentId: 'plex:81', title: 'Part of one', mediaType: 'dash_video', mediaUrl: '/v/81' },
        ...[82, 83].map((n) => ({ id: `plex:${n}`, contentId: `plex:${n}`, title: `Series ${n}`, unopened: true }))] };
    }
    if (bare.startsWith('api/v1/queue/')) return { items: [] };
    const contentId = bare.replace(/^api\/v1\/play\//, '');
    return { contentId, id: contentId, title: contentId, mediaUrl: `/stream/${contentId}` };
  }),
}));

import Player from './Player.jsx';
import { DaysideAPI } from '../../../../frontend/src/lib/api.mjs';

const defaultApi = DaysideAPI.getMockImplementation();
const shown = () => screen.getByTestId('single-player');

describe('a device load of a container on a running Player', () => {
  beforeEach(() => {
    __resetPlayerQueueOpRegistryForTests();
    DaysideAPI.mockClear().mockImplementation(defaultApi);
  });
  afterEach(() => cleanup());

  async function running() {
    const playerRef = createRef();
    render(<Player ref={playerRef} play={[{ contentId: 'plex:before' }]} />);
    await waitFor(() => expect(shown().dataset.contentId).toBe('plex:before'));
    DaysideAPI.mockClear();
    return playerRef;
  }

  it('queues the container as a cold screen does: every clip keeps its window and its surround', async () => {
    const playerRef = await running();
    await act(async () => {
      expect(getPlayerQueueOpRegistry().dispatch({ op: 'play-now', contentId: 'query:tabernacle-songs', shuffle: '1' })).toBe(true);
      await Promise.resolve();
    });
    await waitFor(() => expect(playerRef.current.getQueueSnapshot().items.map((i) => i.id)).toEqual(['plex:619001#7', 'plex:619001#3']));
    const items = playerRef.current.getQueueSnapshot().items;
    for (const item of items) {
      expect(item.surround?.id).toBe('christmas-hall');
      expect(item.segment.end).toBeGreaterThan(item.segment.start);
    }
    await waitFor(() => expect(shown().dataset.contentId).toBe('plex:619001'));
    // The cold path's /queue asks for the shuffle the load asked for.
    expect(DaysideAPI.mock.calls.map(([p]) => p)).toContain('api/v1/queue/query:tabernacle-songs?shuffle=true&opens=titles');
  });

  it('a shelf is queued whole, and a title in it without a media address gets its turn', async () => {
    const playerRef = await running();
    await act(async () => {
      getPlayerQueueOpRegistry().dispatch({ op: 'play-now', contentId: 'query:shelf' });
      await Promise.resolve();
    });
    await waitFor(() => expect(shown().dataset.contentId).toBe('plex:81'));
    expect(playerRef.current.getQueueSnapshot().items.map((i) => i.contentId)).toEqual(expect.arrayContaining(['plex:81', 'plex:82', 'plex:83']));
    act(() => { playerRef.current.advance(); });
    await waitFor(() => expect(shown().dataset.contentId).toBe('plex:82'));
  });

  it('a leaf play-now with no clearRest still replaces only the current item', async () => {
    const playerRef = await running();
    await act(async () => {
      getPlayerQueueOpRegistry().dispatch({ op: 'play-now', contentId: 'plex:leaf' });
      await Promise.resolve();
    });
    await waitFor(() => expect(shown().dataset.contentId).toBe('plex:leaf'));
    expect(DaysideAPI.mock.calls.map(([p]) => p)).toContain('api/v1/play/plex:leaf');
    expect(playerRef.current.getQueueSnapshot().items.map((i) => i.contentId)).toContain('plex:leaf');
  });

  it('an explicit clearRest: false (a Remote\'s Play now) keeps the one-pick behaviour', async () => {
    await running();
    await act(async () => {
      getPlayerQueueOpRegistry().dispatch({ op: 'play-now', contentId: 'query:tabernacle-songs', clearRest: false });
      await Promise.resolve();
    });
    await waitFor(() => expect(shown().dataset.contentId).toBe('query:tabernacle-songs'));
    expect(DaysideAPI.mock.calls.map(([p]) => p).some((p) => p.startsWith('api/v1/queue/'))).toBe(false);
  });

  it('a show begun at an episode (startItem) plays from it, with its place, and the later episodes after it', async () => {
    const playerRef = await running();
    await act(async () => {
      getPlayerQueueOpRegistry().dispatch({ op: 'play-now', contentId: 'plex:59493', startItem: 'plex:2' });
      await Promise.resolve();
    });
    await waitFor(() => expect(shown().dataset.contentId).toBe('plex:2'));
    expect(DaysideAPI.mock.calls.map(([p]) => p)).toContain('api/v1/queue/plex:59493?start=plex%3A2&opens=titles');
    const snap = playerRef.current.getQueueSnapshot();
    expect(snap.items.map((i) => i.contentId)).toEqual(['plex:1', 'plex:2', 'plex:3']);
    expect(snap.items[snap.currentIndex]).toMatchObject({ contentId: 'plex:2', resumePosition: 200 });
  });

  // A hand-off from the phone: the lecture it was on starts where the phone was
  // (seconds, not the saved place) at the phone's speed; the next lecture starts
  // where it would.
  it('a hand-off starts the item at the phone position and plays at the phone speed', async () => {
    const playerRef = await running();
    await act(async () => {
      getPlayerQueueOpRegistry().dispatch({ op: 'play-now', contentId: 'plex:226458', startItem: 'plex:702', startSeconds: '978', playbackRate: '2' });
      await Promise.resolve();
    });
    await waitFor(() => expect(shown().dataset.contentId).toBe('plex:702'));
    const snap = playerRef.current.getQueueSnapshot();
    expect(snap.items[snap.currentIndex]).toMatchObject({ contentId: 'plex:702', seconds: 978, resume: false });
    expect(snap.items[snap.currentIndex + 1].seconds).toBeUndefined();
    await waitFor(() => expect(playerRef.current.getPlaybackRate()).toBe(2));
  });

  it('one item handed off (a leaf play-now) starts at the position and speed too', async () => {
    const playerRef = await running();
    await act(async () => {
      getPlayerQueueOpRegistry().dispatch({ op: 'play-now', contentId: 'plex:leaf2', startSeconds: 61, playbackRate: 1.5 });
      await Promise.resolve();
    });
    await waitFor(() => expect(shown().dataset.contentId).toBe('plex:leaf2'));
    const snap = playerRef.current.getQueueSnapshot();
    expect(snap.items[snap.currentIndex]).toMatchObject({ contentId: 'plex:leaf2', seconds: 61, resume: false });
    await waitFor(() => expect(playerRef.current.getPlaybackRate()).toBe(1.5));
  });

  // A move from another screen (2026-12-11, office TV → tablet): the screen probed
  // /queue and then /play for the same YouTube id before swapping; each went through
  // yt-dlp (~5 s), so the old item played on for 10.4 s. The leaf now swaps at once,
  // and SinglePlayer's own fetch is the only one.
  it('a moved leaf swaps in the same tick: no /queue probe and no /play pre-resolve', async () => {
    const playerRef = await running();
    // Any pre-resolve would hang: the swap must not wait for one.
    DaysideAPI.mockImplementation(() => new Promise(() => {}));
    act(() => {
      getPlayerQueueOpRegistry().dispatch({
        op: 'play-now', contentId: 'youtube:V-pMq-Grr0A', startSeconds: '1426.3', playbackRate: '2',
        moveId: 'mv-1', title: 'Christmas Devotional', thumbnail: '/thumb.jpg',
      });
    });
    expect(shown().dataset.contentId).toBe('youtube:V-pMq-Grr0A');
    expect(DaysideAPI).not.toHaveBeenCalled();
    const snap = playerRef.current.getQueueSnapshot();
    expect(snap.items[snap.currentIndex]).toMatchObject({
      contentId: 'youtube:V-pMq-Grr0A', seconds: 1426.3, resume: false, title: 'Christmas Devotional', thumbnail: '/thumb.jpg',
    });
  });

  it('a move id alone (no position) is a leaf hand-off too', async () => {
    await running();
    act(() => { getPlayerQueueOpRegistry().dispatch({ op: 'play-now', contentId: 'plex:moved', moveId: 'mv-2' }); });
    expect(shown().dataset.contentId).toBe('plex:moved');
    expect(DaysideAPI.mock.calls.map(([p]) => p).some((p) => p.startsWith('api/v1/queue/') || p.startsWith('api/v1/play/'))).toBe(false);
  });
});
