// @vitest-environment dayside-dom
import React from 'react';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, cleanup } from '@testing-library/react';
import { FitnessSoundButton } from './FitnessSoundButton.jsx';
import { FitnessTestMix } from './fitnessMixTestKit.jsx';
import { getMixStore, __resetMixStoreForTests } from '../../../../../__capabilities/audio-mix/browser/runtime/mixStore.js';

// One Sound button opens the screen's channel mixer: no per-panel volume rows.
const mount = () => render(<FitnessTestMix><FitnessSoundButton /></FitnessTestMix>);
const key = (k) => act(() => { fireEvent.keyDown(window, { key: k }); });

describe('FitnessSoundButton', () => {
  beforeEach(() => { localStorage.clear(); __resetMixStoreForTests(); });
  afterEach(cleanup);

  it('opens the mixer with Master, Video, Music, Background, Effects and Games rows', () => {
    mount();
    expect(screen.queryByTestId('channel-mixer-panel')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Sound' }));
    const rows = screen.getAllByRole('group').map((g) => g.getAttribute('aria-label'));
    expect(rows).toEqual(['Master', 'Video', 'Music', 'Background', 'Effects', 'Games']);
    expect(document.querySelector('.touch-volume')).toBeNull();
  });

  it('D-pad Right on Music steps Music only', () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Sound' }));
    key('ArrowDown'); key('ArrowDown');
    key('ArrowRight');
    const { channels } = getMixStore().getView();
    expect(channels.music.level).toBe(95);
    expect(channels.master.level).toBe(100);
    expect(channels.video.level).toBe(90);
  });

  it('B (the fitness pad sends Escape) closes the panel, not mute, and focus returns to the button', () => {
    mount();
    const button = screen.getByRole('button', { name: 'Sound' });
    button.focus();
    fireEvent.click(button);
    key('Escape');
    expect(screen.queryByTestId('channel-mixer-panel')).toBeNull();
    expect(getMixStore().getView().channels.master.muted).toBe(false);
    expect(document.activeElement).toBe(button);
  });
});
