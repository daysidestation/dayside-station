import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

// The music panel's Video row is the loudness of the video playing, and the
// mixer is one visible tap away from it.
const state = vi.hoisted(() => ({
  plexConfig: { music_playlists: [{ id: 'playlist-1', name: 'Workout' }] },
  musicEnabled: true,
  setMusicOverride: vi.fn(),
  setSelectedPlaylistId: vi.fn(),
}));
vi.mock('../../context/FitnessContext.jsx', () => ({ useFitnessContext: () => state }));
vi.mock('../../../../../../__capabilities/playback/browser/player/Player.jsx', () => ({ default: () => null }));
vi.mock('../../../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: vi.fn() }));
vi.mock('../../../../../../frontend/src/services/WebSocketService.js', () => {
  const wsService = { subscribe: vi.fn(() => () => {}), onStatusChange: vi.fn(() => () => {}) };
  return { wsService, default: wsService };
});

const { default: FitnessMusicPlayer } = await import('./FitnessMusicPlayer.jsx');
const { MixProvider, bindSource, getMixStore } = await import('../../../../../../__capabilities/audio-mix/browser/public.js');
const { __resetMixStoreForTests } = await import('../../../../../../__capabilities/audio-mix/browser/runtime/mixStore.js');
const { __resetBindingsForTests } = await import('../../../../../../__capabilities/audio-mix/browser/runtime/bindSource.js');
const { __setMixLoggerForTests } = await import('../../../../../../__capabilities/audio-mix/browser/runtime/mixLog.js');
const { fitnessMixDeclaration } = await import('../../audio/fitnessMixDeclaration.js');
const { videoAssetOf } = await import('../../audio/videoAsset.js');

const EPISODE = videoAssetOf({ contentId: 'plex:602095', grandparentId: 11039 });
let logger;
beforeEach(() => {
  __resetMixStoreForTests();
  __resetBindingsForTests();
  localStorage.clear();
  logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  __setMixLoggerForTests(logger);
});
afterEach(() => cleanup());

function mount(trims) {
  const view = render(
    <MixProvider app="fitness" declaration={fitnessMixDeclaration(null)} defaults={{ master: 100, video: 90, music: 90 }} toast={false}>
      <FitnessMusicPlayer selectedPlaylistId="playlist-1" videoPlayerRef={{ current: { getMediaElement: () => ({}) } }} />
    </MixProvider>,
  );
  const v = getMixStore().getView();
  act(() => { getMixStore().setView({ ...v, contentTrims: trims }, { authoritative: true }); });
  act(() => { bindSource({ gain: { value: 1, setTargetAtTime: vi.fn() }, context: { currentTime: 0 } }, EPISODE.assetId, { contentSelectors: EPISODE.contentSelectors, trimSelector: EPISODE.trimSelector }); });
  fireEvent.keyDown(view.container.querySelector('.music-player-info'), { key: 'Enter' });
  return view;
}

it('shows the show\'s effective loudness, not the Video channel level', () => {
  mount({ 'plex:show:11039': -19.1 });
  // Video 90 (−4 dB) − 4.9 − 19.1 = −28 dB → 30 on the household curve.
  expect(document.getElementById('video-volume-label').textContent).toBe('Video Volume: 30%');
  expect(document.querySelector('[aria-labelledby="video-volume-label"] .touch-volume-button.active').getAttribute('aria-label')).toBe('30% volume');
});

it('with no show trim, Video 90 shows the old default position', () => {
  mount({});
  // −4 − 4.9 = −8.9 dB → 77.75 → the 80 button.
  expect(document.getElementById('video-volume-label').textContent).toBe('Video Volume: 80%');
});

it('a visible Mixer button on the volume panel opens the mixer in one tap and logs it', () => {
  mount({});
  const mixer = screen.getByRole('button', { name: 'Mixer' });
  expect(mixer.closest('.music-player-expanded')).toBeTruthy();
  fireEvent.click(mixer);
  expect(screen.getByTestId('channel-mixer-panel')).toBeTruthy();
  expect(logger.info).toHaveBeenCalledWith('audio-mix.mixer.opened', { channel: 'video', via: 'button' });
});
