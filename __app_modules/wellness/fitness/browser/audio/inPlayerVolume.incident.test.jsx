/**
 * Replay of the 2026-12-18 incident (spec: fitness in-player volume controls
 * content, requirement 6). A show's legacy per-show level was imported as a
 * content trim of −19.1 dB; with Video at 50 the show played at about −44 dB
 * and the in-player control, bound to the Video channel alone, could not
 * bring it back. Now the control shows the show's own loudness and moving it
 * up reaches the old default loudness (Video 90, plex:* trim, no show trim)
 * using only that control.
 */
import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('../../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: vi.fn() }));
vi.mock('../../../../../frontend/src/services/WebSocketService.js', () => {
  const wsService = { subscribe: vi.fn(() => () => {}), onStatusChange: vi.fn(() => () => {}) };
  return { wsService, default: wsService };
});
vi.mock('../context/FitnessContext.jsx', () => ({ useFitnessContext: () => ({}) }));
vi.mock('@/modules/Feedback/FeedbackOverlay.jsx', () => ({ default: () => null }));

const { MixProvider, bindSource, assetGain, getMixStore } = await import('../../../../../__capabilities/audio-mix/browser/public.js');
const { __resetMixStoreForTests } = await import('../../../../../__capabilities/audio-mix/browser/runtime/mixStore.js');
const { __resetBindingsForTests } = await import('../../../../../__capabilities/audio-mix/browser/runtime/bindSource.js');
const { __setMixLoggerForTests } = await import('../../../../../__capabilities/audio-mix/browser/runtime/mixLog.js');
const { gainFromLevel, gainFromTrimDb, dbFromGain } = await import('../../../../../shared/contracts/audio-mix/levels.mjs');
const { fitnessMixDeclaration } = await import('./fitnessMixDeclaration.js');
const { videoAssetOf } = await import('./videoAsset.js');
const { default: FitnessSidebarMenu } = await import('../player/panels/FitnessSidebarMenu.jsx');

const SHOW = 'plex:show:11039';
const EPISODE = videoAssetOf({ contentId: 'plex:602095', grandparentId: 11039 });
const OLD_DEFAULT_GAIN = gainFromLevel(90) * gainFromTrimDb(-4.9);
const playing = () => assetGain(EPISODE.assetId, { contentSelectors: EPISODE.contentSelectors });
const gainNode = () => ({ gain: { value: 1, setTargetAtTime: vi.fn() }, context: { currentTime: 0 } });
const shown = () => {
  const active = document.querySelector('.touch-volume-button.active');
  const label = active?.getAttribute('aria-label') ?? '';
  return /% volume$/.test(label) ? Number(label.replace(/% volume$/, '')) : 0;
};
const press = async (level) => {
  // A keyboard/assistive activation (detail 0) selects that button's level, as a tap does on release.
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: `${level}% volume` }), { detail: 0 }); });
  await act(async () => { await Promise.resolve(); });
};

function mountIncident() {
  const decl = fitnessMixDeclaration(null);
  render(
    <MixProvider app="fitness" declaration={decl} defaults={{ master: 100, video: 50, music: 90 }} toast={false}>
      <FitnessSidebarMenu onClose={vi.fn()} visibility={{}} onToggleVisibility={vi.fn()}
        playerRef={{ current: { getMediaElement: () => ({}) } }} activeSessionId="session" onEndSession={vi.fn()} />
    </MixProvider>,
  );
  const v = getMixStore().getView();
  act(() => { getMixStore().setView({ ...v, contentTrims: { [SHOW]: -19.1 } }, { authoritative: true }); });
  act(() => { bindSource(gainNode(), EPISODE.assetId, { contentSelectors: EPISODE.contentSelectors, trimSelector: EPISODE.trimSelector }); });
}

describe('incident replay: a show trimmed −19.1 dB with Video at 50', () => {
  beforeEach(() => {
    __resetMixStoreForTests();
    __resetBindingsForTests();
    localStorage.clear();
    __setMixLoggerForTests({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() });
  });
  afterEach(() => cleanup());

  it('starts where the incident was: about −44 dB, shown as the lowest lit step (not Video 50)', () => {
    mountIncident();
    expect(dbFromGain(playing())).toBeCloseTo(-44, 1);
    expect(shown()).toBe(10);
  });

  it('pressing the control up one step at a time reaches the old default loudness, every press louder', async () => {
    mountIncident();
    let previous = playing();
    let presses = 0;
    while (playing() < OLD_DEFAULT_GAIN - 1e-9 && presses < 10) {
      const next = Math.min(100, shown() + 10);
      await press(next);
      presses += 1;
      expect(playing()).toBeGreaterThan(previous);
      expect(shown()).toBe(next);
      previous = playing();
    }
    expect(playing()).toBeGreaterThanOrEqual(OLD_DEFAULT_GAIN - 1e-9);
    expect(presses).toBeLessThanOrEqual(7);
    // The show's own trim took the move, not only the channel.
    expect(getMixStore().getView().contentTrims[SHOW]).toBeGreaterThan(-19.1);
  });

  it('one move to the old default position fixes it: the show trim alone (within +20 dB), the Video channel untouched', async () => {
    mountIncident();
    await press(80);
    expect(playing()).toBeGreaterThanOrEqual(OLD_DEFAULT_GAIN - 1e-9);
    expect(shown()).toBe(80);
    const view = getMixStore().getView();
    expect(view.contentTrims[SHOW]).toBeCloseTo(16.9, 6);
    expect(view.channels.video.level).toBe(50);
  });

  it('past the show trim\'s +20 dB the Video channel takes the rest: 100 is reachable', async () => {
    mountIncident();
    await press(100);
    const view = getMixStore().getView();
    expect(view.contentTrims[SHOW]).toBeLessThanOrEqual(20);
    expect(view.channels.video.level).toBeGreaterThan(50);
    expect(shown()).toBe(100);
  });

  it('mute stays the channel\'s mute', async () => {
    mountIncident();
    await press(80);
    const trim = getMixStore().getView().contentTrims[SHOW];
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Mute / Off' }), { detail: 0 }); });
    expect(getMixStore().getView().channels.video.muted).toBe(true);
    expect(getMixStore().getView().contentTrims[SHOW]).toBe(trim);
    expect(playing()).toBe(0);
    expect(shown()).toBe(0);
  });
  it('at the top of the strip the Louder steps appear: 5x takes the show 14 dB past full (Video 100, the trim the rest), 2x is +6 dB', async () => {
    mountIncident();
    expect(screen.queryByRole('group', { name: 'Louder' })).toBeNull();
    await press(100);
    const full = playing();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'This show 5 times louder than full' })); });
    await act(async () => { await Promise.resolve(); });
    expect(getMixStore().getView().contentTrims[SHOW]).toBeCloseTo(18.9, 6);
    expect(getMixStore().getView().channels.video.level).toBe(100);
    expect(dbFromGain(playing() / full)).toBeCloseTo(14, 1);
    expect(screen.getByRole('button', { name: 'This show 5 times louder than full' }).getAttribute('aria-pressed')).toBe('true');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'This show 2 times louder than full' })); });
    await act(async () => { await Promise.resolve(); });
    expect(dbFromGain(playing() / full)).toBeCloseTo(6, 1);
    expect(screen.getByRole('button', { name: 'This show 2 times louder than full' }).getAttribute('aria-pressed')).toBe('true');
    // A press on the strip comes back inside it, and the Louder steps go.
    await press(80);
    expect(screen.queryByRole('group', { name: 'Louder' })).toBeNull();
  });
});
