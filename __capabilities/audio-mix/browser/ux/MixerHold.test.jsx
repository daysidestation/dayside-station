import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, act, cleanup, screen, fireEvent } from '@testing-library/react';

vi.mock('../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: vi.fn() }));
vi.mock('../../../../frontend/src/services/WebSocketService.js', () => {
  const wsService = { subscribe: vi.fn(() => () => {}), onStatusChange: vi.fn(() => () => {}) };
  return { wsService, default: wsService };
});

const { MixerHold, HOLD_MS } = await import('./MixerHold.jsx');
const { isMixerPanelOpen } = await import('./mixerPanelOpen.js');
const { MixProvider } = await import('../runtime/MixProvider.jsx');
const { useAudioChannel } = await import('../runtime/useAudioChannel.js');
const { getMixStore, __resetMixStoreForTests } = await import('../runtime/mixStore.js');
const { __resetDuckManagerForTests } = await import('../runtime/ducks.js');

const DECL = { channels: ['video', 'music', 'effects'], defaultChannel: 'effects', assets: {}, safety: {} };

// An inline strip like the old ones: it acts on pointerdown / click (keyboard).
function Strip({ channel, value }) {
  const ch = useAudioChannel(channel);
  return (
    <button type="button" data-testid="strip" onPointerDown={() => ch.set(value)} onClick={(e) => { if (e.detail === 0) ch.set(value); }}>
      {channel} {ch.level}
    </button>
  );
}

const mount = (onOpenChange) => render(
  <MixProvider app="app-a" declaration={DECL} toast={false}>
    <MixerHold channel="music" onOpenChange={onOpenChange}><Strip channel="music" value={20} /></MixerHold>
  </MixProvider>,
);
const music = () => getMixStore().getView().channels.music;
const panel = () => screen.queryByTestId('channel-mixer-panel');

describe('MixerHold', () => {
  beforeEach(() => {
    __resetMixStoreForTests();
    __resetDuckManagerForTests();
    localStorage.clear();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'Date'] });
  });
  afterEach(() => { cleanup(); vi.useRealTimers(); });

  it('a short tap does what the control always did, and opens nothing', () => {
    mount();
    const start = music().level;
    expect(start).not.toBe(20);
    act(() => { vi.advanceTimersByTime(1000); });
    fireEvent.pointerDown(screen.getByTestId('strip'), { button: 0 });
    act(() => { vi.advanceTimersByTime(150); });
    fireEvent.pointerUp(screen.getByTestId('strip'));
    act(() => { vi.advanceTimersByTime(1000); });
    expect(music().level).toBe(20);
    expect(panel()).toBeNull();
  });

  it('a long press opens the compact mixer on its channel, puts the level back, and its release does nothing', () => {
    const onOpenChange = vi.fn();
    mount(onOpenChange);
    act(() => { vi.advanceTimersByTime(1000); });
    const start = music().level;
    fireEvent.pointerDown(screen.getByTestId('strip'), { button: 0 });
    expect(music().level).toBe(20);
    act(() => { vi.advanceTimersByTime(HOLD_MS + 10); });
    expect(panel()).not.toBeNull();
    expect(panel().className).toContain('mix-panel--compact');
    expect(screen.getByTestId('mix-row-music').className).toContain('is-focused');
    expect(screen.queryByTestId('mix-row-master')).toBeNull();
    expect(onOpenChange).toHaveBeenLastCalledWith(true);
    expect(isMixerPanelOpen()).toBe(true);
    act(() => { vi.advanceTimersByTime(10); });
    expect(music().level).toBe(start);
    const up = fireEvent.pointerUp(screen.getByTestId('strip'));
    expect(up).toBe(false); // the release is swallowed
    const click = fireEvent.click(screen.getByTestId('strip'), { detail: 1 });
    expect(click).toBe(false);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(panel()).toBeNull();
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
    expect(isMixerPanelOpen()).toBe(false);
  });

  it('holding Enter on the focused control opens the mixer too', () => {
    mount();
    act(() => { vi.advanceTimersByTime(1000); });
    const strip = screen.getByTestId('strip');
    strip.focus();
    fireEvent.keyDown(strip, { key: 'Enter' });
    act(() => { vi.advanceTimersByTime(300); });
    fireEvent.keyDown(strip, { key: 'Enter', repeat: true });
    expect(panel()).toBeNull();
    act(() => { vi.advanceTimersByTime(400); });
    fireEvent.keyDown(strip, { key: 'Enter', repeat: true });
    expect(panel()).not.toBeNull();
  });

  it('holding gamepad A on the focused control opens the mixer; a quick A does not', () => {
    let a = false;
    const frames = [];
    vi.stubGlobal('requestAnimationFrame', (fn) => { frames.push(fn); return frames.length; });
    vi.stubGlobal('cancelAnimationFrame', () => {});
    Object.defineProperty(navigator, 'getGamepads', {
      configurable: true,
      value: () => [{ id: 'pad', index: 0, buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: i === 0 && a })), axes: [0, 0] }],
    });
    const tick = (ms = 16) => act(() => { vi.advanceTimersByTime(ms); frames.splice(0).forEach((fn) => fn(0)); });
    mount();
    act(() => { vi.advanceTimersByTime(1000); });
    act(() => { screen.getByTestId('strip').focus(); });
    tick();
    a = true; tick(); tick(200); a = false; tick();
    expect(panel()).toBeNull();
    a = true; tick(); tick(300); tick(350);
    expect(panel()).not.toBeNull();
    vi.unstubAllGlobals();
    delete navigator.getGamepads;
  });
});
