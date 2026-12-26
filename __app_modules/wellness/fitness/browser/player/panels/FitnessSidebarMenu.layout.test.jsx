import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
const ctx = { value: {} };
vi.mock('../../context/FitnessContext.jsx', () => ({ useFitnessContext: () => ctx.value }));
// The Video row is the loudness of the video playing (audio mix useContentLevel).
const video = vi.hoisted(() => ({ set: null, setTrim: null, content: null }));
vi.mock('../../../../../../__capabilities/audio-mix/browser/public.js', async (importOriginal) => ({
  ...(await importOriginal()),
  useAudioChannel: () => ({ level: 50, muted: false, set: video.set, step: () => {}, toggleMute: () => {} }),
  useContentLevel: () => ({ level: 50, audible: true, muted: false, channelLevel: 50, content: video.content, set: video.set, setTrim: video.setTrim }),
}));
vi.mock('@/modules/Feedback/FeedbackOverlay.jsx', () => ({ default: ({ open, onClose }) => open ? <div role="dialog" aria-label="Feedback"><button onClick={onClose}>Close feedback</button></div> : null }));
import FitnessSidebarMenu from './FitnessSidebarMenu.jsx';
import { getPlaybackFit, setPlaybackFit } from '../../../../../../__capabilities/playback/browser/playback-fit.mjs';
const props = () => { video.set = vi.fn(); video.setTrim = vi.fn(); return { onClose: vi.fn(), visibility: {}, onToggleVisibility: vi.fn(), playerRef: { current: { getMediaElement: () => ({}) } }, activeSessionId: 'session', onEndSession: vi.fn() }; };
afterEach(() => { vi.useRealTimers(); ctx.value = {}; video.content = null; });
describe('Settings primary controls and interaction', () => {
  it('stacks bottom-up by priority: End Session top, then tools, webcam, treasure, volume, Boost, Close last', () => {
    const { container } = render(<FitnessSidebarMenu {...props()} />);
    const order = [
      screen.getByRole('button', { name: /End current/ }),
      screen.getByRole('button', { name: 'Send feedback' }),
      screen.getByRole('button', { name: 'Controllers' }),
      screen.getByRole('button', { name: /Hard-reload/ }),
      screen.getByRole('checkbox', { name: 'Sidebar Webcam' }),
      screen.getByRole('checkbox', { name: 'Treasure Box' }),
      screen.getByRole('group', { name: 'Picture' }),
      screen.getByRole('group', { name: 'Video volume' }),
      screen.getByRole('group', { name: 'Boost' }),
      screen.getByRole('button', { name: 'Close settings' }),
    ];
    for (let i = 1; i < order.length; i++) {
      expect(order[i - 1].compareDocumentPosition(order[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    expect(container.querySelector('details')).toBeNull();
    expect(screen.queryByText('More')).toBeNull();
    expect(container.querySelector('.sidebar-menu-footer .close-btn')).toBeTruthy();
    expect(container.querySelectorAll('#settings-video-volume-label')).toHaveLength(1);
  });
  it('Picture sets the screen\'s fit: the saved mode is pressed, a tap changes it, and a change from the phone shows here', () => {
    setPlaybackFit('fit');
    render(<FitnessSidebarMenu {...props()} />);
    const fit = screen.getByRole('button', { name: /^Picture Fit/ });
    const zoom = screen.getByRole('button', { name: /^Picture Zoom/ });
    expect(fit.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(zoom);
    expect(getPlaybackFit()).toBe('zoom');
    expect(document.documentElement.getAttribute('data-playback-fit')).toBe('zoom');
    expect(zoom.getAttribute('aria-pressed')).toBe('true');
    act(() => { setPlaybackFit('fill'); });
    expect(screen.getByRole('button', { name: /^Picture Fill/ }).getAttribute('aria-pressed')).toBe('true');
    setPlaybackFit('fit');
  });
  it('Picture is offered only while a show is playing', () => {
    render(<FitnessSidebarMenu {...props()} appMode="browse" />);
    expect(screen.queryByRole('group', { name: 'Picture' })).toBeNull();
  });
  it('Tools is one row of three: each button stacks its glyph over a short label', () => {
    render(<FitnessSidebarMenu {...props()} />);
    const tools = screen.getByRole('region', { name: 'Tools' });
    const buttons = [...tools.querySelectorAll(':scope > button')];
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual(['Send feedback', 'Controllers', 'Hard-reload the app (bypasses cache)']);
    expect(buttons.map((b) => b.querySelector('.tool-label')?.textContent)).toEqual(['Feedback', 'Controllers', 'Reload']);
    for (const b of buttons) expect(b.querySelector('.tool-glyph')?.getAttribute('aria-hidden')).toBe('true');
  });
  it('focuses Close on open without holding the menu open', () => {
    vi.useFakeTimers(); const p = props(); render(<FitnessSidebarMenu {...p} />);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close settings' }));
    act(() => vi.advanceTimersByTime(6000)); expect(p.onClose).not.toHaveBeenCalled();
  });
  it('Escape closes; with the End Session confirm open it dismisses only the confirm', () => {
    const p = props(); render(<FitnessSidebarMenu {...p} />);
    fireEvent.click(screen.getByRole('button', { name: /End current/ }));
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'End this fitness session?' }), { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'End this fitness session?' })).toBeNull();
    expect(p.onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole('button', { name: 'Close settings' }), { key: 'Escape' });
    expect(p.onClose).toHaveBeenCalledTimes(1);
  });
  it('a tap on the empty band above the stack closes; a tap on a control does not', () => {
    const p = props(); const { container } = render(<FitnessSidebarMenu {...p} />);
    fireEvent.click(container.querySelector('.settings-stack'));
    expect(p.onClose).not.toHaveBeenCalled();
    fireEvent.click(container.querySelector('.sidebar-menu-content'));
    expect(p.onClose).toHaveBeenCalledTimes(1);
  });
  it('Up/Down walk the stack in visual order; the volume strip is one stop, its Mixer button another', () => {
    render(<FitnessSidebarMenu {...props()} />);
    const close = screen.getByRole('button', { name: 'Close settings' });
    fireEvent.keyDown(close, { key: 'ArrowUp' });
    expect(document.activeElement.closest('.touch-volume')).toBeTruthy();
    fireEvent.keyDown(document.activeElement, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Mixer' }));
    fireEvent.keyDown(document.activeElement, { key: 'ArrowUp' });
    // The Picture row is one stop, on its pressed mode.
    expect(document.activeElement.getAttribute('aria-label')).toMatch(/^Picture /);
    expect(document.activeElement.getAttribute('aria-pressed')).toBe('true');
    fireEvent.keyDown(document.activeElement, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(screen.getByRole('checkbox', { name: 'Background music' }));
    fireEvent.keyDown(document.activeElement, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(screen.getByRole('checkbox', { name: 'Treasure Box' }));
    fireEvent.keyDown(document.activeElement, { key: 'ArrowDown' });
    fireEvent.keyDown(document.activeElement, { key: 'ArrowDown' });
    fireEvent.keyDown(document.activeElement, { key: 'ArrowDown' });
    fireEvent.keyDown(document.activeElement, { key: 'ArrowDown' });
    fireEvent.keyDown(document.activeElement, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(close);
  });
  it('with a show playing, the Boost row is one stop above Close (on the pressed step); Left/Right move in it without boosting', () => {
    video.content = { assetId: 'plex:7', selector: 'plex:show:9', trimDb: 6 };
    render(<FitnessSidebarMenu {...props()} />);
    fireEvent.keyDown(screen.getByRole('button', { name: 'Close settings' }), { key: 'ArrowUp' });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Video boost 2 times' }));
    fireEvent.keyDown(document.activeElement, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Video boost 5 times' }));
    expect(video.setTrim).not.toHaveBeenCalled();
    fireEvent.keyDown(document.activeElement, { key: 'ArrowUp' });
    expect(document.activeElement.closest('.touch-volume')).toBeTruthy();
  });
  it('Left/Right on the volume strip step the level', () => {
    const p = props(); render(<FitnessSidebarMenu {...p} />);
    fireEvent.keyDown(screen.getByRole('button', { name: 'Close settings' }), { key: 'ArrowUp' });
    const start = document.activeElement;
    fireEvent.keyDown(start, { key: 'ArrowRight' });
    expect(document.activeElement).not.toBe(start);
    expect(video.set).toHaveBeenCalledTimes(1);
  });
  it('offers the Music toggle on an untagged video, where on forces music for it', () => {
    const setMusicOverride = vi.fn();
    ctx.value = { musicAllowed: false, musicOverride: null, setMusicOverride };
    render(<FitnessSidebarMenu {...props()} />);
    const music = screen.getByRole('checkbox', { name: 'Background music' });
    expect(music.checked).toBe(false);
    fireEvent.click(music);
    expect(setMusicOverride).toHaveBeenCalledWith(true);
  });
  it('a forced-on untagged video shows checked and turns off', () => {
    const setMusicOverride = vi.fn();
    ctx.value = { musicAllowed: false, musicOverride: true, setMusicOverride };
    render(<FitnessSidebarMenu {...props()} />);
    const music = screen.getByRole('checkbox', { name: 'Background music' });
    expect(music.checked).toBe(true);
    fireEvent.click(music);
    expect(setMusicOverride).toHaveBeenCalledWith(false);
  });
  it('the Music toggle on a tagged video toggles the override', () => {
    const p = props();
    const setMusicOverride = vi.fn();
    ctx.value = { musicAllowed: true, musicOverride: null, setMusicOverride };
    render(<FitnessSidebarMenu {...p} />);
    const music = screen.getByRole('checkbox', { name: 'Background music' });
    expect(music.checked).toBe(true);
    expect(music.compareDocumentPosition(screen.getByRole('group', { name: 'Video volume' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(music);
    expect(setMusicOverride).toHaveBeenCalledWith(false);
  });
  it('a silenced allowed overlay turns back on through the toggle', () => {
    const setMusicOverride = vi.fn();
    ctx.value = { musicAllowed: true, musicOverride: false, setMusicOverride };
    render(<FitnessSidebarMenu {...props()} />);
    const music = screen.getByRole('checkbox', { name: 'Background music' });
    expect(music.checked).toBe(false);
    fireEvent.click(music);
    expect(setMusicOverride).toHaveBeenCalledWith(null);
  });
  it('visibility works with keyboard-compatible checkbox change', () => {
    const p = props(); render(<FitnessSidebarMenu {...p} />);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Sidebar Webcam' }));
    expect(p.onToggleVisibility).toHaveBeenCalledWith('sidebarCam');
  });
  it('volume buttons support semantic activation and set the Video channel', () => {
    const p = props(); render(<FitnessSidebarMenu {...p} />);
    fireEvent.click(screen.getByRole('button', { name: '30% volume' }));
    expect(video.set).toHaveBeenCalledWith(30);
  });
  it('Boost 1x / 2x / 5x / 10x set the playing show\'s content trim to 0 / +6 / +14 / +20 dB; the active one is pressed', () => {
    video.content = { assetId: 'plex:7', selector: 'plex:show:9', trimDb: 14 };
    render(<FitnessSidebarMenu {...props()} />);
    const group = screen.getByRole('group', { name: 'Boost' });
    const buttons = [...group.querySelectorAll('button')];
    expect(buttons.map((b) => b.textContent)).toEqual(['1x', '2x', '5x', '10x']);
    expect(buttons.map((b) => b.getAttribute('aria-pressed'))).toEqual(['false', 'false', 'true', 'false']);
    for (const b of buttons) expect(b.disabled).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Video boost 10 times' }));
    expect(video.setTrim).toHaveBeenLastCalledWith(20);
    fireEvent.click(screen.getByRole('button', { name: 'Video boost 2 times' }));
    expect(video.setTrim).toHaveBeenLastCalledWith(6);
    fireEvent.click(screen.getByRole('button', { name: 'Video boost 1 times' }));
    expect(video.setTrim).toHaveBeenLastCalledWith(0);
    fireEvent.click(screen.getByRole('button', { name: 'Video boost 5 times' }));
    expect(video.setTrim).toHaveBeenLastCalledWith(14);
    expect(video.set).not.toHaveBeenCalled();
  });
  it('Boost: a trim set elsewhere (not a boost step) presses none; no trim is 1x; nothing playing disables the row', () => {
    video.content = { assetId: 'plex:7', selector: 'plex:show:9', trimDb: -19.1 };
    const { unmount } = render(<FitnessSidebarMenu {...props()} />);
    expect(screen.getByRole('group', { name: 'Boost' }).querySelectorAll('[aria-pressed="true"]')).toHaveLength(0);
    unmount();
    video.content = { assetId: 'plex:7', selector: 'plex:show:9', trimDb: null };
    const second = render(<FitnessSidebarMenu {...props()} />);
    expect(screen.getByRole('button', { name: 'Video boost 1 times' }).getAttribute('aria-pressed')).toBe('true');
    second.unmount();
    video.content = null;
    render(<FitnessSidebarMenu {...props()} />);
    for (const b of screen.getByRole('group', { name: 'Boost' }).querySelectorAll('button')) expect(b.disabled).toBe(true);
  });
  it('a long press on the Video strip opens the mixer (no visible button for it); the menu stays open under it, Escape closes only the mixer', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'Date'] });
    const p = props(); render(<FitnessSidebarMenu {...p} />);
    expect(screen.queryByRole('button', { name: /^Sound$/ })).toBeNull();
    act(() => vi.advanceTimersByTime(1000));
    const strip = document.querySelector('.touch-volume');
    fireEvent.pointerDown(strip, { button: 0 });
    act(() => vi.advanceTimersByTime(700));
    expect(screen.getByTestId('channel-mixer-panel')).toBeTruthy();
    fireEvent.pointerUp(strip);
    act(() => vi.advanceTimersByTime(20000));
    expect(p.onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(screen.queryByTestId('channel-mixer-panel')).toBeNull();
    expect(p.onClose).not.toHaveBeenCalled();
  });
  it('End Session retains explicit confirmation', () => {
    const p = props(); render(<FitnessSidebarMenu {...p} />);
    fireEvent.click(screen.getByRole('button', { name: /End current/ }));
    expect(p.onEndSession).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'End this fitness session?' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'End Session' }));
    expect(p.onEndSession).toHaveBeenCalledTimes(1);
  });
  it('a tap that focuses a control still dismisses after idle', () => {
    vi.useFakeTimers(); const p = props(); render(<FitnessSidebarMenu {...p} />);
    const toggle = screen.getByRole('checkbox', { name: 'Sidebar Webcam' });
    fireEvent.pointerDown(toggle); fireEvent.focus(toggle); fireEvent.click(toggle);
    act(() => vi.advanceTimersByTime(5001)); expect(p.onClose).toHaveBeenCalledTimes(1);
  });
  it('keeps open while a control retains keyboard focus, then dismisses after idle blur', () => {
    vi.useFakeTimers(); const p = props(); render(<FitnessSidebarMenu {...p} />);
    const button = screen.getByRole('button', { name: /End current/ });
    fireEvent.keyDown(button, { key: 'Tab' }); fireEvent.focus(button);
    act(() => vi.advanceTimersByTime(6000)); expect(p.onClose).not.toHaveBeenCalled();
    fireEvent.blur(button, { relatedTarget: document.body });
    act(() => vi.advanceTimersByTime(5001)); expect(p.onClose).toHaveBeenCalledTimes(1);
  });
  it('keeps the feedback dialog mounted beyond menu idle while it is open', () => {
    vi.useFakeTimers(); const p = props(); const { container } = render(<FitnessSidebarMenu {...p} />);
    fireEvent.pointerDown(container.firstChild);
    fireEvent.click(screen.getByRole('button', { name: 'Send feedback' }));
    act(() => vi.advanceTimersByTime(6000));
    expect(p.onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Feedback' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close feedback' }));
    act(() => vi.advanceTimersByTime(5001));
    expect(p.onClose).toHaveBeenCalledTimes(1);
  });
  it('scroll activity renews the dismissal timer', () => {
    vi.useFakeTimers(); const p = props(); const { container } = render(<FitnessSidebarMenu {...p} />);
    fireEvent.pointerDown(container.firstChild);
    act(() => vi.advanceTimersByTime(4000));
    fireEvent.scroll(container.querySelector('.sidebar-menu-content'));
    act(() => vi.advanceTimersByTime(4000)); expect(p.onClose).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1001)); expect(p.onClose).toHaveBeenCalledTimes(1);
  });
  it('the volume row has a visible Mixer button (44px) that opens the mixer in one tap and keeps the menu open', () => {
    vi.useFakeTimers();
    const p = props(); render(<FitnessSidebarMenu {...p} />);
    const row = screen.getByRole('group', { name: 'Video volume' }).closest('.touch-volume-item');
    const mixer = screen.getByRole('button', { name: 'Mixer' });
    expect(row.contains(mixer)).toBe(true);
    expect(mixer.className).toContain('mixer-button');
    fireEvent.click(mixer);
    expect(screen.getByTestId('channel-mixer-panel')).toBeTruthy();
    act(() => vi.advanceTimersByTime(6000));
    expect(p.onClose).not.toHaveBeenCalled();
  });
});
