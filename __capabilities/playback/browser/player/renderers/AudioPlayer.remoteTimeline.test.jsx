import React from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const socket = vi.hoisted(() => ({ listeners: new Set() }));
const api = vi.hoisted(() => ({ DaysideAPI: vi.fn() }));

vi.mock('../../../../../frontend/src/hooks/useWebSocket.js', async () => {
  const React = await import('react');
  return {
    useWebSocketSubscription: (_topic, callback) => React.useEffect(() => {
      socket.listeners.add(callback);
      return () => socket.listeners.delete(callback);
    }, [callback]),
  };
});
vi.mock('../../../../../frontend/src/lib/api.mjs', () => api);

import { AudioPlayer } from './AudioPlayer.jsx';
import { ScreenVolumeContext } from '../../../../../frontend/src/lib/volume/ScreenVolumeContext.js';

// What GET api/v1/play/intake/<id> answers (the live stream is endless).
const intake = {
  id: 'intake:phone-1', assetId: 'intake:phone-1', mediaUrl: '/api/v1/intake/phone-1/stream',
  mediaType: 'audio', format: 'audio', title: 'Test Book', duration: 3600, resumable: false, isLive: true,
  thumbnail: null, image: null, type: 'intake', subtitle: 'Test Author',
  metadata: { contentFormat: 'audio', live: true, timeline: 'remote', transport: 'remote', intakeId: 'phone-1',
    artist: 'Test Author', album: 'Test Book', sourceName: 'Test Phone', positionMs: 600000, durationMs: 3600000,
    playbackState: 'paused' },
};

const push = (type, data) => act(() => { for (const fn of socket.listeners) fn({ topic: 'intake:session', type, data }); });
const commands = () => api.DaysideAPI.mock.calls.filter(([p]) => p.endsWith('/command')).map(([, body]) => body.command);
const playLogs = () => api.DaysideAPI.mock.calls.filter(([p]) => p === 'api/v1/play/log');

let playSpy;
let pauseSpy;
let loadSpy;
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-08T12:00:00Z'));
  socket.listeners.clear();
  api.DaysideAPI.mockReset();
  api.DaysideAPI.mockImplementation((path) => (path.endsWith('/command')
    ? Promise.resolve({ ok: true })
    : Promise.reject(new Error('HTTP 404'))));
  playSpy = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  pauseSpy = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  loadSpy = vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

function mount(extra = {}, master = 1) {
  const controllerRef = { current: null };
  const onProgress = vi.fn();
  const advance = vi.fn();
  const view = render(
    <ScreenVolumeContext.Provider value={{ effectiveMaster: master }}>
      <AudioPlayer media={{ ...intake, ...extra }} advance={advance} clear={() => {}} volume={1}
        onProgress={onProgress} onController={(c) => { controllerRef.current = c; }} />
    </ScreenVolumeContext.Provider>
  );
  const node = view.container.querySelector('audio');
  return { ...view, node, controllerRef, onProgress, advance };
}

describe('a phone audio intake item in the shared AudioPlayer', () => {
  it('reads like an audiobook: header, title and the phone position, not the stream clock', () => {
    const { container } = mount();
    expect(container.querySelector('.audio-header').textContent).toBe('Test Author - Test Book');
    expect(container.querySelector('.audio-footer').textContent).toBe('Test Book');
    expect(container.querySelector('.audio-timing').textContent).not.toMatch(/Invalid/);
    expect(container.querySelector('.audio-timing').textContent).toMatch(/^10:00 \/ 1:00:00$/);
  });

  it('lifts the curtain mid-book, as for a track at the same place', () => {
    const { container } = mount();
    expect(container.querySelector('.shader').className).toContain('off');
  });

  it('keeps the curtain off at the very start and at the end of the book', () => {
    const start = mount({ metadata: { ...intake.metadata, positionMs: 0 } });
    expect(start.container.querySelector('.shader').className).toContain('off');
    cleanup();
    const end = mount({ metadata: { ...intake.metadata, positionMs: 3599500 } });
    expect(end.container.querySelector('.shader').className).toContain('off');
  });

  it.each([['0', 0], ['null', null]])('with durationMs %s shows only the position and keeps the curtain off', (_name, durationMs) => {
    const { container } = mount({ duration: undefined, metadata: { ...intake.metadata, durationMs } });
    expect(container.querySelector('.audio-timing').textContent).toBe('10:00');
    expect(container.querySelector('.shader').className).toContain('off');
  });

  it('shows a cover when the item carries one', () => {
    const { container } = mount({ image: '/api/v1/intake/phone-1/cover' });
    expect(container.querySelector('img.cover').getAttribute('src')).toBe('/api/v1/intake/phone-1/cover');
  });

  it('starts the live stream at once and never seeks it, even with Infinity duration', () => {
    const { node } = mount();
    Object.defineProperty(node, 'duration', { configurable: true, value: Infinity });
    expect(playSpy).toHaveBeenCalled();
    act(() => { node.dispatchEvent(new Event('loadedmetadata')); node.dispatchEvent(new Event('timeupdate')); });
    expect(node.currentTime).toBe(0);
    expect(pauseSpy).not.toHaveBeenCalled();
  });

  it('applies the screen volume like any other audio', () => {
    const { node } = mount({}, 0.1);
    expect(node.volume).toBeCloseTo(0.1);
  });

  it('follows the phone: ticks while playing, holds when paused', () => {
    const { container } = mount();
    push('intake.session.progressed', { sourceId: 'phone-1', transport: 'playing', positionMs: 620000, track: {} });
    act(() => { vi.advanceTimersByTime(5000); });
    expect(container.querySelector('.audio-timing').textContent).toMatch(/^10:25 \//);
    push('intake.session.progressed', { sourceId: 'phone-1', transport: 'paused', positionMs: 630000, track: {} });
    act(() => { vi.advanceTimersByTime(5000); });
    expect(container.querySelector('.audio-timing').textContent).toMatch(/^10:30 \//);
  });

  it('renames itself when the phone changes book', () => {
    const { container } = mount();
    push('intake.session.changed', { sourceId: 'phone-1', transport: 'playing', positionMs: 0,
      track: { title: 'Next Book', artist: 'Next Author', album: 'Next Album', durationMs: 1000000 } });
    expect(container.querySelector('.audio-header').textContent).toBe('Next Author - Next Album');
    expect(container.querySelector('.audio-footer').textContent).toBe('Next Book');
  });

  it('routes the Player transport to phone commands', () => {
    const { controllerRef } = mount();
    const c = controllerRef.current;
    act(() => { c.toggle(); });
    expect(commands()).toEqual(['play']);
    act(() => { c.toggle(); });
    expect(commands()).toEqual(['play', 'pause']);
    act(() => { c.seekRelative(30); });
    act(() => { c.seekRelative(-10); });
    act(() => { c.seek(c.getCurrentTime() + 120); });
    act(() => { c.stop(); });
    expect(commands()).toEqual(['play', 'pause', 'next', 'previous', 'next', 'pause']);
    expect(pauseSpy).not.toHaveBeenCalled();
  });

  it('reports the phone timeline to onProgress and to the controller', () => {
    const { controllerRef, onProgress } = mount();
    expect(onProgress).toHaveBeenLastCalledWith(expect.objectContaining({ currentTime: 600, duration: 3600, paused: true }));
    expect(controllerRef.current.getCurrentTime()).toBe(600);
    expect(controllerRef.current.getDuration()).toBe(3600);
  });

  it('stays on screen, stopped, when the session ends', () => {
    const { container, advance } = mount();
    push('intake.session.ended', { sourceId: 'phone-1' });
    act(() => { vi.advanceTimersByTime(5000); });
    expect(advance).not.toHaveBeenCalled();
    expect(container.querySelector('.audio-header').textContent).toBe('Test Author - Test Book');
  });

  it('reloads the stream with backoff when it ends or errors, without advancing', () => {
    const { node, advance } = mount();
    act(() => { node.dispatchEvent(new Event('ended')); });
    expect(loadSpy).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(1000); });
    expect(loadSpy).toHaveBeenCalledTimes(1);
    act(() => { node.dispatchEvent(new Event('error')); });
    act(() => { vi.advanceTimersByTime(1000); });
    expect(loadSpy).toHaveBeenCalledTimes(1);
    act(() => { vi.advanceTimersByTime(1000); });
    expect(loadSpy).toHaveBeenCalledTimes(2);
    expect(advance).not.toHaveBeenCalled();
  });

  it('retries a refused autoplay and plays once the browser allows it', async () => {
    playSpy.mockReset();
    playSpy.mockRejectedValueOnce(Object.assign(new Error('not allowed'), { name: 'NotAllowedError' }))
      .mockResolvedValue();
    mount();
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(playSpy).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(playSpy).toHaveBeenCalledTimes(2);
  });

  it('a transport command retries the stream too', async () => {
    playSpy.mockReset();
    playSpy.mockRejectedValueOnce(Object.assign(new Error('not allowed'), { name: 'NotAllowedError' }))
      .mockResolvedValue();
    const { controllerRef } = mount();
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    act(() => { controllerRef.current.play(); });
    expect(playSpy).toHaveBeenCalledTimes(2);
  });

  it('writes no play/log', () => {
    const { node } = mount();
    push('intake.session.progressed', { sourceId: 'phone-1', transport: 'playing', positionMs: 620000, track: {} });
    act(() => { vi.advanceTimersByTime(60000); node.dispatchEvent(new Event('timeupdate')); });
    cleanup();
    expect(playLogs()).toHaveLength(0);
  });
});
