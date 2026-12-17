import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, act, cleanup, screen } from '@testing-library/react';

vi.mock('@/lib/logging/Logger.js', () => ({
  __esModule: true,
  default: () => ({ child: () => ({ info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() }) }),
}));
vi.mock('../../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: vi.fn() }));
vi.mock('../../../../../frontend/src/services/WebSocketService.js', () => {
  const wsService = { subscribe: vi.fn(() => () => {}), onStatusChange: vi.fn(() => () => {}) };
  return { wsService, default: wsService };
});

const { useGamepadKeys } = await import('./useGamepadKeys.js');
const { TouchVolumeButtons } = await import('../../../../../__capabilities/playback/browser/volume/TouchVolumeButtons.jsx');
const { MixerHold, HOLD_MS } = await import('../../../../../__capabilities/audio-mix/browser/ux/MixerHold.jsx');
const { MixProvider } = await import('../../../../../__capabilities/audio-mix/browser/runtime/MixProvider.jsx');
const { useAudioChannel } = await import('../../../../../__capabilities/audio-mix/browser/runtime/useAudioChannel.js');
const { getMixStore, __resetMixStoreForTests } = await import('../../../../../__capabilities/audio-mix/browser/runtime/mixStore.js');
const { __resetDuckManagerForTests } = await import('../../../../../__capabilities/audio-mix/browser/runtime/ducks.js');

const DECL = { channels: ['video', 'music', 'effects'], defaultChannel: 'effects', assets: {}, safety: {} };
const writes = [];
// Re-renders the hold every 100 ms with a fresh inline onOpenChange, the way a live host does.
function Churn({ children }) {
  const [n, setN] = React.useState(0);
  React.useEffect(() => { const t = setInterval(() => setN((v) => v + 1), 100); return () => clearInterval(t); }, []);
  return children(n);
}
const normalClicks = [];

function Strip({ channel }) {
  const ch = useAudioChannel(channel);
  return <TouchVolumeButtons controlId="t" currentLevel={ch.level} onSelect={(l) => { writes.push(l); ch.set(l); }} />;
}
// A host like the fitness screens: A clicks whatever has focus.
function Host({ children }) {
  useGamepadKeys(true, (key) => { if (key === 'Enter') document.activeElement?.click?.(); });
  return children;
}

describe('gamepad A on an activate-on-release control', () => {
  let a = false;
  const frames = [];
  const padObj = { id: 'pad', index: 0, buttons: Array.from({ length: 17 }, () => ({ pressed: false })), axes: [0, 0] };
  const tick = (ms = 16) => act(() => { vi.advanceTimersByTime(ms); frames.splice(0).forEach((fn) => fn(0)); });

  beforeEach(() => {
    writes.length = 0; normalClicks.length = 0; a = false; frames.length = 0;
    __resetMixStoreForTests(); __resetDuckManagerForTests(); localStorage.clear();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance', 'Date'] });
    vi.stubGlobal('requestAnimationFrame', (fn) => { frames.push(fn); return frames.length; });
    vi.stubGlobal('cancelAnimationFrame', () => {});
    Object.defineProperty(navigator, 'getGamepads', {
      configurable: true,
      value: () => { padObj.buttons[0].pressed = a; return [padObj]; },
    });
    render(
      <MixProvider app="app-a" declaration={DECL} toast={false}>
        <Host>
          <Churn>{(n) => (
            <MixerHold channel="music" onOpenChange={() => n}><Strip channel="music" /></MixerHold>
          )}</Churn>
          <button type="button" data-testid="plain" onClick={() => normalClicks.push(1)}>plain</button>
        </Host>
      </MixProvider>,
    );
    act(() => { vi.advanceTimersByTime(1000); });
    tick();
  });
  afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); delete navigator.getGamepads; });

  it('a short A on a strip segment writes that level once, on release', () => {
    const seg = document.querySelector('.touch-volume-button[aria-label="20% volume"]');
    act(() => { seg.focus(); });
    tick();
    a = true; tick(); tick(100);
    expect(writes).toEqual([]);
    a = false; tick();
    expect(writes).toEqual([20]);
    expect(screen.queryByTestId('channel-mixer-panel')).toBeNull();
  });

  it('A held 700 ms opens the mixer and writes nothing', () => {
    const seg = document.querySelector('.touch-volume-button[aria-label="20% volume"]');
    act(() => { seg.focus(); });
    tick();
    a = true; for (let i = 0; i < 45; i++) tick(16);
    expect(screen.queryByTestId('channel-mixer-panel')).not.toBeNull();
    a = false; tick();
    expect(writes).toEqual([]);
    expect(HOLD_MS).toBeLessThan(700);
    expect(getMixStore().getView().channels.music.level).not.toBe(20);
  });

  it('A on a normal button still activates on press', () => {
    const plain = screen.getByTestId('plain');
    act(() => { plain.focus(); });
    tick();
    a = true; tick();
    expect(normalClicks.length).toBe(1);
    a = false; tick();
    expect(normalClicks.length).toBe(1);
  });
});
