import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, act, cleanup, screen, fireEvent } from '@testing-library/react';

vi.mock('../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: vi.fn() }));
vi.mock('../../../../frontend/src/services/WebSocketService.js', () => {
  const wsService = { subscribe: vi.fn(() => () => {}), onStatusChange: vi.fn(() => () => {}) };
  return { wsService, default: wsService };
});

const { TouchVolumeButtons } = await import('../../../playback/browser/volume/TouchVolumeButtons.jsx');
const { MixerHold, HOLD_MS } = await import('./MixerHold.jsx');
const { isMixerPanelOpen } = await import('./mixerPanelOpen.js');
const { MixProvider } = await import('../runtime/MixProvider.jsx');
const { useAudioChannel } = await import('../runtime/useAudioChannel.js');
const { getMixStore, __resetMixStoreForTests } = await import('../runtime/mixStore.js');
const { __resetDuckManagerForTests } = await import('../runtime/ducks.js');

const DECL = { channels: ['video', 'music', 'effects'], defaultChannel: 'effects', assets: {}, safety: {} };

const writes = [];
// The real inline strip: it chooses a segment on press and applies it on release.
function Strip({ channel }) {
  const ch = useAudioChannel(channel);
  return <TouchVolumeButtons controlId="t" currentLevel={ch.level} onSelect={(l) => { writes.push(l); ch.set(l); }} />;
}
const press = (el, extra = {}) => {
  el.getBoundingClientRect = () => ({ left: 0, width: 1100, top: 0, height: 40, right: 1100, bottom: 40 });
  return ptr('pointerdown', el, { clientX: 220, ...extra }); // 20%
};
// jsdom has no PointerEvent: a MouseEvent of the pointer type carries clientX.
const ptr = (type, el, props = {}) => {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, ...props });
  Object.defineProperty(e, 'pointerId', { value: 1 });
  act(() => { el.dispatchEvent(e); });
  return !e.defaultPrevented;
};
const strip = () => document.querySelector('.touch-volume');

const mount = (onOpenChange) => render(
  <MixProvider app="app-a" declaration={DECL} toast={false}>
    <MixerHold channel="music" onOpenChange={onOpenChange}><Strip channel="music" /></MixerHold>
  </MixProvider>,
);
const music = () => getMixStore().getView().channels.music;
const panel = () => screen.queryByTestId('channel-mixer-panel');

describe('MixerHold', () => {
  beforeEach(() => {
    writes.length = 0;
    __resetMixStoreForTests();
    __resetDuckManagerForTests();
    localStorage.clear();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'Date'] });
  });
  afterEach(() => { cleanup(); vi.useRealTimers(); });

  it('a short tap applies its segment once, on release, and opens nothing', () => {
    mount();
    const start = music().level;
    expect(start).not.toBe(20);
    act(() => { vi.advanceTimersByTime(1000); });
    press(strip());
    act(() => { vi.advanceTimersByTime(150); });
    expect(music().level).toBe(start); // nothing on press
    ptr('pointerup', strip());
    act(() => { vi.advanceTimersByTime(1000); });
    expect(music().level).toBe(20);
    expect(writes).toEqual([20]);
    expect(panel()).toBeNull();
  });

  it('a long press opens the mixer and writes nothing, before or after release', () => {
    const onOpenChange = vi.fn();
    mount(onOpenChange);
    act(() => { vi.advanceTimersByTime(1000); });
    const start = music().level;
    press(strip());
    expect(music().level).toBe(start);
    act(() => { vi.advanceTimersByTime(HOLD_MS + 10); });
    expect(music().level).toBe(start);
    expect(writes).toEqual([]);
    expect(panel()).not.toBeNull();
    expect(panel().className).toContain('mix-panel--compact');
    expect(screen.getByTestId('mix-row-music').className).toContain('is-focused');
    expect(screen.queryByTestId('mix-row-master')).toBeNull();
    expect(onOpenChange).toHaveBeenLastCalledWith(true);
    expect(isMixerPanelOpen()).toBe(true);
    const up = ptr('pointerup', strip());
    expect(up).toBe(false); // the release is swallowed
    expect(music().level).toBe(start);
    const click = fireEvent.click(strip(), { detail: 1 });
    expect(click).toBe(false);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(panel()).toBeNull();
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
    expect(isMixerPanelOpen()).toBe(false);
  });

  it('a cancelled press writes nothing', () => {
    mount();
    act(() => { vi.advanceTimersByTime(1000); });
    const start = music().level;
    press(strip());
    act(() => { vi.advanceTimersByTime(100); });
    ptr('pointercancel', strip());
    ptr('pointerup', strip());
    act(() => { vi.advanceTimersByTime(1000); });
    expect(music().level).toBe(start);
    expect(writes).toEqual([]);
    expect(panel()).toBeNull();
  });

  it('a short Enter applies on keyup; a held Enter opens the mixer and applies nothing', () => {
    mount();
    act(() => { vi.advanceTimersByTime(1000); });
    const start = music().level;
    const key = document.querySelector('.touch-volume-button[aria-label="20% volume"]');
    key.focus();
    fireEvent.keyDown(key, { key: 'Enter' });
    expect(music().level).toBe(start);
    fireEvent.keyUp(key, { key: 'Enter' });
    expect(music().level).toBe(20);
    const key30 = document.querySelector('.touch-volume-button[aria-label="30% volume"]');
    key30.focus();
    fireEvent.keyDown(key30, { key: 'Enter' });
    act(() => { vi.advanceTimersByTime(HOLD_MS + 10); });
    fireEvent.keyDown(key30, { key: 'Enter', repeat: true });
    expect(panel()).not.toBeNull();
    fireEvent.keyUp(key30, { key: 'Enter' });
    expect(music().level).toBe(20);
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
    act(() => { document.querySelector('.touch-volume-button').focus(); });
    tick();
    a = true; tick(); tick(200); a = false; tick();
    expect(panel()).toBeNull();
    a = true; tick(); tick(300); tick(350);
    expect(panel()).not.toBeNull();
    vi.unstubAllGlobals();
    delete navigator.getGamepads;
  });
});
