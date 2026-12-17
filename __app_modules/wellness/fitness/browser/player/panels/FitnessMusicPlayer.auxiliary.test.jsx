import React from 'react';
import { render } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

// Music behind a workout is not the household's "what was played": the workout
// is. Its Player is auxiliary, so it posts no play/log. Before, both Players
// reported under the screen's one device id, and the play ledger (one session
// per screen) opened a new row on every heartbeat, alternating song and workout.
const state = vi.hoisted(() => ({
  plexConfig: { music_playlists: [{ id: 'playlist-1', name: 'Workout' }] },
  musicEnabled: true,
  setMusicOverride: vi.fn(),
  setSelectedPlaylistId: vi.fn(),
}));
const playerProps = vi.hoisted(() => []);
vi.mock('../../context/FitnessContext.jsx', () => ({ useFitnessContext: () => state }));
vi.mock('../../../../../../__capabilities/playback/browser/player/Player.jsx', () => ({
  default: (props) => { if (props) playerProps.push(props); return null; },
}));
import FitnessMusicPlayer from './FitnessMusicPlayer.jsx';
import { getMixStore, __resetMixStoreForTests } from '../../../../../../__capabilities/audio-mix/browser/runtime/mixStore.js';
import { gainFromLevel } from '../../../../../../shared/contracts/audio-mix/levels.mjs';
import { fitnessMixDeclaration } from '../../audio/fitnessMixDeclaration.js';

it('plays the workout music in an auxiliary Player', () => {
  const view = render(<FitnessMusicPlayer selectedPlaylistId="playlist-1" />);
  expect(playerProps.length).toBeGreaterThan(0);
  expect(playerProps.at(-1)).toMatchObject({ playerType: 'audio', auxiliary: true });
  view.unmount();
});

it('the Player starts at the mixed gain and hands each element it mounts to the binding', () => {
  __resetMixStoreForTests();
  getMixStore().setDeclaration(fitnessMixDeclaration(null));
  getMixStore().setView({ deviceId: 's', revision: 1, curve: { kind: 'db', rangeDb: 40 }, step: 5, locks: [], contentTrims: {},
    channels: { master: { level: 100, muted: false }, music: { level: 50, muted: false } } });
  const view = render(<FitnessMusicPlayer selectedPlaylistId="playlist-1" />);
  expect(playerProps.at(-1).play.volume).toBeCloseTo(gainFromLevel(50), 4);
  const el = document.createElement('audio');
  playerProps.at(-1).onMediaRef(el);
  expect(el.volume).toBeCloseTo(gainFromLevel(50), 4);
  view.unmount();
  __resetMixStoreForTests();
});

it('the expanded controls hold one Sound button (the screen mixer), no volume rows', async () => {
  const { fireEvent, screen } = await import('@testing-library/react');
  const view = render(<FitnessMusicPlayer selectedPlaylistId="playlist-1" />);
  fireEvent.keyDown(view.container.querySelector('.music-player-info'), { key: 'Enter' });
  expect(screen.getByRole('button', { name: 'Sound' })).toBeTruthy();
  expect(view.container.querySelector('.touch-volume')).toBeNull();
  view.unmount();
});
