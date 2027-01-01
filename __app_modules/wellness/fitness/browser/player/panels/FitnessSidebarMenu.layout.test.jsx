import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
const ctx = { value: {} };
vi.mock('../../context/FitnessContext.jsx', () => ({ useFitnessContext: () => ctx.value }));
// The Video row is the loudness of the video playing (audio mix useContentLevel).
const video = vi.hoisted(() => ({ set: null, setOver: null, musicSet: null, content: null, over: 0, level: 50 }));
vi.mock('../../../../../../__capabilities/audio-mix/browser/public.js', async (importOriginal) => ({
  ...(await importOriginal()),
  useAudioChannel: () => ({ level: 50, muted: false, set: video.set, step: () => {}, toggleMute: () => {} }),
  useContentLevel: (channel) => (channel === 'music'
    ? { level: 40, audible: true, muted: false, channelLevel: 90, over: 0, content: null, set: video.musicSet, setOver: () => {} }
    : { level: video.level, audible: true, muted: false, channelLevel: 50, over: video.over, content: video.content, set: video.set, setOver: video.setOver }),
}));
vi.mock('@/modules/Feedback/FeedbackOverlay.jsx', () => ({ default: ({ open, onClose }) => open ? <div role="dialog" aria-label="Feedback"><button onClick={onClose}>Close feedback</button></div> : null }));
import FitnessSidebarMenu from './FitnessSidebarMenu.jsx';
import { getPlaybackFit, setPlaybackFit } from '../../../../../../__capabilities/playback/browser/playback-fit.mjs';
const props = () => { video.set = vi.fn(); video.setOver = vi.fn(); video.musicSet = vi.fn(); return { onClose: vi.fn(), visibility: {}, onToggleVisibility: vi.fn(), playerRef: { current: { getMediaElement: () => ({}) } }, activeSessionId: 'session', onEndSession: vi.fn() }; };
afterEach(() => { vi.useRealTimers(); ctx.value = {}; video.content = null; video.over = 0; video.level = 50; });
describe('Settings primary controls and interaction', () => {
  it('three groups, top to bottom: Session (End, Equipment, tools), Screen (Picture, Webcam, Treasure Box), Sound (This show, Music, All channels), then Close', () => {
    const { container } = render(<FitnessSidebarMenu {...props()} />);
    const order = [
      screen.getByRole('region', { name: 'Session' }),
      screen.getByRole('button', { name: /End current/ }),
      screen.getByRole('button', { name: 'Equipment' }),
      screen.getByRole('button', { name: 'Controllers' }),
      screen.getByRole('button', { name: 'Send feedback' }),
      screen.getByRole('button', { name: /Hard-reload/ }),
      screen.getByRole('region', { name: 'Screen' }),
      screen.getByRole('group', { name: 'Picture' }),
      screen.getByRole('checkbox', { name: 'Sidebar Webcam' }),
      screen.getByRole('checkbox', { name: 'Treasure Box' }),
      screen.getByRole('region', { name: 'Sound' }),
      screen.getByRole('group', { name: 'This show' }),
      screen.getByRole('checkbox', { name: 'Background music' }),
      screen.getByRole('group', { name: 'Music' }),
      screen.getByRole('button', { name: 'All channels' }),
      screen.getByRole('button', { name: 'Close settings' }),
    ];
    for (let i = 1; i < order.length; i++) {
      expect(order[i - 1].compareDocumentPosition(order[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    expect([...container.querySelectorAll('.menu-group-label')].map((l) => l.textContent)).toEqual(['Session', 'Screen', 'Sound']);
    expect(container.querySelector('.sidebar-menu-footer .close-btn')).toBeTruthy();
    expect(container.querySelectorAll('#settings-video-volume-label')).toHaveLength(1);
    // One way into the mixer, and no second video control.
    expect(container.querySelectorAll('[data-mixer-button]')).toHaveLength(1);
    expect(screen.queryByRole('group', { name: 'Boost' })).toBeNull();
  });
  it('outside the player there is no Sound group', () => {
    render(<FitnessSidebarMenu {...props()} appMode="browse" />);
    expect(screen.queryByRole('region', { name: 'Sound' })).toBeNull();
    expect(screen.getByRole('checkbox', { name: 'Sidebar Webcam' })).toBeTruthy();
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
  it('the tools are two rows of tiles: each button stacks its glyph over a short label', () => {
    const { container } = render(<FitnessSidebarMenu {...props()} />);
    const rows = [...container.querySelectorAll('.settings-tools')].map((row) => [...row.querySelectorAll(':scope > button')]);
    expect(rows.map((row) => row.map((b) => b.querySelector('.tool-label')?.textContent)))
      .toEqual([['End Session', 'Equipment'], ['Controllers', 'Feedback', 'Reload']]);
    for (const b of rows.flat()) expect(b.querySelector('svg.menu-glyph')?.getAttribute('aria-hidden')).toBe('true');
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
  it('Up/Down walk the stack in visual order; each strip and the Picture row are one stop', () => {
    ctx.value = { musicAllowed: true, musicOverride: null, setMusicOverride: vi.fn() };
    render(<FitnessSidebarMenu {...props()} />);
    const close = screen.getByRole('button', { name: 'Close settings' });
    const up = () => fireEvent.keyDown(document.activeElement, { key: 'ArrowUp' });
    fireEvent.keyDown(close, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'All channels' }));
    up();
    expect(document.activeElement.closest('.touch-volume')?.getAttribute('aria-labelledby')).toBe('settings-music-volume-label');
    up();
    expect(document.activeElement).toBe(screen.getByRole('checkbox', { name: 'Background music' }));
    up();
    expect(document.activeElement.closest('.touch-volume')?.getAttribute('aria-labelledby')).toBe('settings-video-volume-label');
    up();
    expect(document.activeElement).toBe(screen.getByRole('checkbox', { name: 'Treasure Box' }));
    up(); up();
    // The Picture row is one stop, on its pressed mode.
    expect(document.activeElement.getAttribute('aria-label')).toMatch(/^Picture /);
    expect(document.activeElement.getAttribute('aria-pressed')).toBe('true');
    for (let i = 0; i < 7; i++) fireEvent.keyDown(document.activeElement, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(close);
  });
  it('the Louder steps appear only once the show is at the top of its strip; Left/Right move in them without boosting', () => {
    video.content = { assetId: 'plex:7', selector: 'plex:show:9', trimDb: 0, label: 'Insanity' };
    const first = render(<FitnessSidebarMenu {...props()} />);
    expect(screen.queryByRole('group', { name: 'Louder' })).toBeNull();
    first.unmount();
    video.level = 100;
    render(<FitnessSidebarMenu {...props()} />);
    const louder = screen.getByRole('group', { name: 'Louder' });
    expect([...louder.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['2x', '3x', '5x']);
    expect(louder.querySelectorAll('[aria-pressed="true"]')).toHaveLength(0);
    const two = screen.getByRole('button', { name: 'This show 2 times louder than full' });
    two.focus();
    fireEvent.keyDown(two, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'This show 3 times louder than full' }));
    expect(video.setOver).not.toHaveBeenCalled();
  });
  it('Left/Right on the volume strip step the level', () => {
    const p = props(); render(<FitnessSidebarMenu {...p} />);
    const start = screen.getByRole('button', { name: '50% volume' });
    start.focus();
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
    expect(screen.getByRole('group', { name: 'This show' }).compareDocumentPosition(music) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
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
  it('the show strip sets the show\'s level; the Music strip sets the music\'s, and is off with the music', () => {
    ctx.value = { musicAllowed: true, musicOverride: null, setMusicOverride: vi.fn() };
    const first = render(<FitnessSidebarMenu {...props()} />);
    fireEvent.click(screen.getByRole('button', { name: '30% volume' }));
    expect(video.set).toHaveBeenCalledWith(30);
    expect(video.musicSet).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Music 70% volume' }));
    expect(video.musicSet).toHaveBeenCalledWith(70);
    first.unmount();
    ctx.value = { musicAllowed: true, musicOverride: false, setMusicOverride: vi.fn() };
    render(<FitnessSidebarMenu {...props()} />);
    for (const b of screen.getByRole('group', { name: 'Music' }).querySelectorAll('button')) expect(b.disabled).toBe(true);
  });
  it('This show names what the level is saved for', () => {
    video.content = { assetId: 'plex:7', selector: 'plex:show:9', trimDb: -7, label: 'Insanity: Unhinged' };
    const first = render(<FitnessSidebarMenu {...props()} />);
    expect(first.container.querySelector('.mix-hint').textContent).toBe('Insanity: Unhinged');
    expect(first.container.querySelector('.mix-hint').getAttribute('title')).toBe('This level is saved for Insanity: Unhinged');
    first.unmount();
    render(<FitnessSidebarMenu {...props()} playerRef={{ current: { getMediaElement: () => null } }} />);
    expect(document.querySelector('.mix-hint').textContent).toBe('nothing playing');
  });
  it('Louder 2x / 3x / 5x put the show 6 / 9.5 / 14 dB past full; the step nearest where it sits is pressed', () => {
    video.content = { assetId: 'plex:7', selector: 'plex:show:9', trimDb: 18.9, label: 'Quiet Show' };
    video.level = 100; video.over = 15.1;
    render(<FitnessSidebarMenu {...props()} />);
    const buttons = [...screen.getByRole('group', { name: 'Louder' }).querySelectorAll('button')];
    expect(buttons.map((b) => b.getAttribute('aria-pressed'))).toEqual(['false', 'false', 'true']);
    fireEvent.click(screen.getByRole('button', { name: 'This show 5 times louder than full' }));
    expect(video.setOver).toHaveBeenLastCalledWith(14);
    fireEvent.click(screen.getByRole('button', { name: 'This show 2 times louder than full' }));
    expect(video.setOver).toHaveBeenLastCalledWith(6);
    expect(video.set).not.toHaveBeenCalled();
  });
  it('a show that is not the player\'s to save (nothing bound) offers no Louder steps', () => {
    video.content = null; video.level = 100;
    render(<FitnessSidebarMenu {...props()} />);
    expect(screen.queryByRole('group', { name: 'Louder' })).toBeNull();
  });
  it('a long press on a strip does not open the mixer; All channels is the one way in', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'Date'] });
    const p = props(); render(<FitnessSidebarMenu {...p} />);
    act(() => vi.advanceTimersByTime(1000));
    const strip = document.querySelector('.touch-volume');
    fireEvent.pointerDown(strip, { button: 0 });
    act(() => vi.advanceTimersByTime(700));
    expect(screen.queryByTestId('channel-mixer-panel')).toBeNull();
    fireEvent.pointerUp(strip);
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
  it('All channels is a full row in the Sound group that opens the mixer in one tap and keeps the menu open', () => {
    vi.useFakeTimers();
    const p = props(); render(<FitnessSidebarMenu {...p} />);
    const mixer = screen.getByRole('button', { name: 'All channels' });
    expect(screen.getByRole('region', { name: 'Sound' }).contains(mixer)).toBe(true);
    expect(mixer.className).toContain('mixer-row');
    fireEvent.click(mixer);
    expect(screen.getByRole('dialog', { name: 'All channels' })).toBeTruthy();
    act(() => vi.advanceTimersByTime(6000));
    expect(p.onClose).not.toHaveBeenCalled();
  });
});
