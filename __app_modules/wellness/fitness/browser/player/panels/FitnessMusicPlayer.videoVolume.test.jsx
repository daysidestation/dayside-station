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
const playerProps = vi.hoisted(() => []);
const media = vi.hoisted(() => ({ audio: null }));
vi.mock('../../../../../../__capabilities/playback/browser/player/Player.jsx', async () => {
  const React = await import('react');
  return {
    default: React.forwardRef((props, ref) => {
      playerProps.push(props);
      React.useImperativeHandle(ref, () => ({ getMediaElement: () => media.audio, pause: () => media.audio?.pause(), play: () => media.audio?.play() }));
      return null;
    }),
  };
});
vi.mock('../../../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: vi.fn(), ContentDisplayUrl: () => 'data:,' }));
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
  media.audio = null;
  playerProps.length = 0;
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

it('the music row shows and moves the playlist\'s loudness: its own trim, else the unseen-playlist trim', async () => {
  mount({ 'playlist:*': -10 });
  // Hand the music Player's element to the binding, as the Player does on mount.
  media.audio = document.createElement('audio');
  act(() => { playerProps.at(-1).onMediaRef(media.audio); });
  // The panel re-reads the element on the next render (reopen the controls).
  fireEvent.keyDown(document.querySelector('.music-player-info'), { key: 'Enter' });
  fireEvent.keyDown(document.querySelector('.music-player-info'), { key: 'Enter' });
  // Music 90 (−4 dB) − 10 = −14 dB → 65 → the 60 button (a tie snaps down).
  expect(document.getElementById('music-volume-label').textContent).toBe('Music Volume: 60%');
  await act(async () => { fireEvent.click(document.querySelector('[aria-labelledby="music-volume-label"] button[aria-label="50% volume"]'), { detail: 0 }); });
  const view = getMixStore().getView();
  expect(view.contentTrims['playlist:playlist-1']).toBeCloseTo(-16, 6);
  expect(view.contentTrims['playlist:*']).toBe(-10);
  expect(view.channels.music.level).toBe(90);
  expect(document.getElementById('music-volume-label').textContent).toBe('Music Volume: 50%');
});

it.each(['manual', 'memo', 'replacement', 'track change'])('music resumes only its own pause on the same audio element (%s)', intent => {
  const makeAudio = paused => ({
    paused, pause: vi.fn(function () { this.paused = true; }), play: vi.fn(),
  });
  media.audio = makeAudio(intent === 'manual');
  const tree = () => <MixProvider app="fitness" declaration={fitnessMixDeclaration(null)} defaults={{ master: 100 }} toast={false}>
    <FitnessMusicPlayer selectedPlaylistId="playlist-1" />
  </MixProvider>;
  state.voiceMemoOverlayState = { open: false };
  const view = render(tree());
  state.voiceMemoOverlayState = { open: true };
  view.rerender(tree());
  expect(media.audio.paused).toBe(true);
  if (intent === 'replacement') media.audio = makeAudio(true);
  if (intent === 'track change') {
    act(() => playerProps.at(-1).onProgress({ paused: true, media: { contentId: 'second' } }));
  }
  state.voiceMemoOverlayState = { open: false };
  view.rerender(tree());
  expect(media.audio.play).toHaveBeenCalledTimes(intent === 'memo' ? 1 : 0);
});
