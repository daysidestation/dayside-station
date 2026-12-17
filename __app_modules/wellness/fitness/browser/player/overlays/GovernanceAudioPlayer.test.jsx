import React from 'react';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render } from '@testing-library/react';
import GovernanceAudioPlayer from "./GovernanceAudioPlayer.jsx";

let playSpy, pauseSpy;
beforeAll(() => {
  // jsdom doesn't implement these — mock so the component can call them.
  playSpy = vi.spyOn(window.HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  pauseSpy = vi.spyOn(window.HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
});
afterEach(() => { playSpy.mockClear(); pauseSpy.mockClear(); });

describe('GovernanceAudioPlayer — paused prop', () => {
  it('pauses the audio when paused becomes true, and resumes when false', () => {
    const { rerender } = render(<GovernanceAudioPlayer trackKey="locked" paused={false} />);
    // Initial play attempt happened (track loaded, not paused).
    expect(playSpy).toHaveBeenCalled();

    pauseSpy.mockClear();
    rerender(<GovernanceAudioPlayer trackKey="locked" paused={true} />);
    expect(pauseSpy).toHaveBeenCalled();

    playSpy.mockClear();
    rerender(<GovernanceAudioPlayer trackKey="locked" paused={false} />);
    expect(playSpy).toHaveBeenCalled();
  });

  it('does not auto-play a freshly-loaded track while paused', () => {
    playSpy.mockClear();
    render(<GovernanceAudioPlayer trackKey="locked" paused={true} />);
    expect(playSpy).not.toHaveBeenCalled();
  });
});

describe('GovernanceAudioPlayer — audio mix', () => {
  it('its element is bound to the governance.lock_music asset: Effects moves it, nothing else writes it', async () => {
    const { getMixStore, __resetMixStoreForTests } = await import('../../../../../../__capabilities/audio-mix/browser/runtime/mixStore.js');
    const { __resetBindingsForTests } = await import('../../../../../../__capabilities/audio-mix/browser/runtime/bindSource.js');
    const { fitnessMixDeclaration } = await import('../../audio/fitnessMixDeclaration.js');
    __resetMixStoreForTests();
    __resetBindingsForTests();
    const store = getMixStore();
    store.setDeclaration(fitnessMixDeclaration(null));
    let rev = 0;
    const view = (effects) => ({ deviceId: 'screen-a', revision: ++rev, curve: { kind: 'db', rangeDb: 40 }, step: 5, locks: [], contentTrims: {},
      channels: { master: { level: 100, muted: false }, effects: { level: effects, muted: false } } });
    store.setView(view(100), { authoritative: true });
    const { container, rerender } = render(<GovernanceAudioPlayer trackKey="locked" />);
    const el = container.querySelector('audio');
    expect(el.volume).toBeCloseTo(0.851, 3); // trim −1.4 dB ≈ today's 0.85
    rerender(<GovernanceAudioPlayer trackKey="init" />);
    expect(el.volume).toBeCloseTo(0.851, 3);
    store.setView(view(80));
    expect(el.volume).toBeCloseTo(0.851 * 0.398, 3);
  });
});
