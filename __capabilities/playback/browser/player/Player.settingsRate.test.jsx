// A screen starting a Plex item with no rate from anywhere plays it at the speed
// the playback settings layer resolves (GET /api/v1/playback-settings); a rate
// that was given (a hand-off, the item's own) is never replaced by it.
import React, { createRef } from 'react';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./components/SinglePlayer.jsx', () => ({
  SinglePlayer: ({ contentId }) => <div data-testid="single-player" data-content-id={contentId} />,
}));
vi.mock('../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: vi.fn() }));

import Player from './Player.jsx';
import { DaysideAPI } from '../../../../frontend/src/lib/api.mjs';

const settingsCalls = () => DaysideAPI.mock.calls.map(([p]) => p).filter((p) => String(p).startsWith('api/v1/playback-settings'));
const answer = (value) => (path) => (String(path).startsWith('api/v1/playback-settings')
  ? Promise.resolve({ context: { collectionKey: 'plex:900' }, settings: { playbackRate: { value, source: 'personClass' } } })
  : Promise.resolve({ items: [] }));

describe('Player: the settings layer sets the speed when nothing else did', () => {
  beforeEach(() => DaysideAPI.mockReset());
  afterEach(() => cleanup());

  it('a Plex item with no rate plays at the resolved speed', async () => {
    DaysideAPI.mockImplementation(answer(1.5));
    const ref = createRef();
    render(<Player ref={ref} play={[{ contentId: 'plex:9001', mediaType: 'video', title: 'Lecture' }]} clear={() => {}} />);
    await waitFor(() => expect(ref.current.getPlaybackRate()).toBe(1.5));
    expect(settingsCalls()).toEqual(['api/v1/playback-settings?contentId=plex%3A9001']);
  });

  it('a hand-off speed wins and the settings layer is not asked', async () => {
    DaysideAPI.mockImplementation(answer(1.5));
    const ref = createRef();
    render(<Player ref={ref} play={[{ contentId: 'plex:9002', mediaType: 'video', loadPlaybackRate: 2 }]} clear={() => {}} />);
    await waitFor(() => expect(ref.current.getPlaybackRate()).toBe(2));
    await new Promise((r) => setTimeout(r, 20));
    expect(ref.current.getPlaybackRate()).toBe(2);
    expect(settingsCalls()).toEqual([]);
  });

  it('an item with its own rate, and anything not Plex, are not asked about', async () => {
    DaysideAPI.mockImplementation(answer(1.5));
    render(<Player play={[{ contentId: 'plex:9003', mediaType: 'video', playbackRate: 1.25 }]} clear={() => {}} />);
    render(<Player play={[{ contentId: 'files:video/a.mp4', mediaType: 'video' }]} clear={() => {}} />);
    await new Promise((r) => setTimeout(r, 20));
    expect(settingsCalls()).toEqual([]);
  });

  it('no answer leaves the speed at 1', async () => {
    DaysideAPI.mockImplementation((p) => (String(p).startsWith('api/v1/playback-settings') ? Promise.reject(new Error('offline')) : Promise.resolve({ items: [] })));
    const ref = createRef();
    render(<Player ref={ref} play={[{ contentId: 'plex:9004', mediaType: 'video' }]} clear={() => {}} />);
    await waitFor(() => expect(settingsCalls()).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 20));
    expect(ref.current.getPlaybackRate()).toBe(1);
  });

  it('a rate set on the screen before the answer lands is kept', async () => {
    let land;
    DaysideAPI.mockImplementation((p) => (String(p).startsWith('api/v1/playback-settings')
      ? new Promise((r) => { land = () => r({ settings: { playbackRate: { value: 1.5 } } }); })
      : Promise.resolve({ items: [] })));
    const ref = createRef();
    render(<Player ref={ref} play={[{ contentId: 'plex:9005', mediaType: 'video' }]} clear={() => {}} />);
    await waitFor(() => expect(settingsCalls()).toHaveLength(1));
    await act(async () => { ref.current.setPlaybackRate(1.25); });
    await act(async () => { land(); await Promise.resolve(); await Promise.resolve(); });
    expect(ref.current.getPlaybackRate()).toBe(1.25);
  });

  it('after a hand-off speed, the next item of the same collection keeps it (no settings ask)', async () => {
    DaysideAPI.mockImplementation(answer(1));
    const ref = createRef();
    const lecture = (n, extra = {}) => ({ contentId: `plex:95${n}`, mediaType: 'video', grandparentTitle: 'A Course', parentTitle: 'Season 1', ...extra });
    render(<Player ref={ref} play={[lecture(1, { loadPlaybackRate: 2 }), lecture(2)]} clear={() => {}} />);
    await waitFor(() => expect(ref.current.getPlaybackRate()).toBe(2));
    await act(async () => { ref.current.advance(1); });
    await waitFor(() => expect(ref.current.getQueueSnapshot().items[ref.current.getQueueSnapshot().currentIndex].contentId).toBe("plex:952"));
    await new Promise((r) => setTimeout(r, 20));
    expect(ref.current.getPlaybackRate()).toBe(2);
    expect(settingsCalls()).toEqual([]);
  });
});
