/**
 * Every in-context volume panel of the fitness app shows a visible Mixer
 * button, and one tap on it opens the full mixer on that panel's channel.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('../../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: vi.fn() }));
vi.mock('../../../../../frontend/src/services/WebSocketService.js', () => {
  const wsService = { subscribe: vi.fn(() => () => {}), onStatusChange: vi.fn(() => () => {}) };
  return { wsService, default: wsService };
});

const { MixProvider } = await import('../../../../../__capabilities/audio-mix/browser/public.js');
const { __resetMixStoreForTests } = await import('../../../../../__capabilities/audio-mix/browser/runtime/mixStore.js');
const { __setMixLoggerForTests } = await import('../../../../../__capabilities/audio-mix/browser/runtime/mixLog.js');
const { fitnessMixDeclaration } = await import('../audio/fitnessMixDeclaration.js');
const { default: DanceVolumeModal } = await import('./DancePartyWidget/DanceVolumeModal.jsx');
const { default: GameSoundSheet } = await import('./SkylineGlider/GameSoundSheet.jsx');
const { VolumeModal } = await import('./CycleGame/home/VolumeModal.jsx');

let logger;
beforeEach(() => {
  __resetMixStoreForTests();
  localStorage.clear();
  logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  __setMixLoggerForTests(logger);
});
afterEach(() => cleanup());

const inMix = (ui) => render(<MixProvider app="fitness" declaration={fitnessMixDeclaration(null)} toast={false}>{ui}</MixProvider>);

const opensMixer = (channel) => {
  expect(screen.queryByTestId('channel-mixer-panel')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Mixer' }));
  expect(screen.getByTestId('channel-mixer-panel')).toBeTruthy();
  expect(logger.info).toHaveBeenCalledWith('audio-mix.mixer.opened', { channel, via: 'button' });
};

describe('in-context volume panels: a visible Mixer button opens the mixer', () => {
  it('the dance-party volume panel', () => {
    inMix(<DanceVolumeModal onClose={vi.fn()} channels={[
      { id: 'music', label: 'Music', level: 50, onSelect: vi.fn() },
      { id: 'video', label: 'Video sound', level: 40, onSelect: vi.fn() },
    ]} />);
    expect(screen.getAllByRole('button', { name: 'Mixer' })).toHaveLength(1);
    opensMixer('music');
  });

  it('the game sound sheet (and it tells the host the mixer is open)', () => {
    const onMixerOpenChange = vi.fn();
    inMix(<GameSoundSheet level={60} muted={false} onLevel={vi.fn()} onToggleMute={vi.fn()} classPrefix="skyline-sound" onMixerOpenChange={onMixerOpenChange} />);
    expect(screen.getByRole('button', { name: 'Mixer' }).className).toContain('skyline-sound__mixer');
    opensMixer('games');
    expect(onMixerOpenChange).toHaveBeenLastCalledWith(true);
  });

  it('the cycle-game volume panel', () => {
    inMix(<VolumeModal volume={0.6} onSetVolume={vi.fn()} onClose={vi.fn()} />);
    opensMixer('games');
  });
});
