import { it, expect, vi, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { VideoPlayer } from './VideoPlayer.jsx';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('adopts the paused prebuffer once without rewinding it or losing the fade', () => {
  const video = document.createElement('video');
  const mediaUrl = '/api/v1/proxy/plex/library/parts/42/123/file.mp4';
  video.src = mediaUrl;
  const seek = vi.fn();
  Object.defineProperties(video, {
    readyState: { value: 4 }, duration: { value: 3292 },
    currentTime: { get: () => 1750.2, set: seek },
  });
  const play = vi.spyOn(video, 'play').mockResolvedValue();
  vi.spyOn(video, 'pause').mockImplementation(() => {});
  vi.spyOn(video, 'load').mockImplementation(() => {});
  const media = { mediaUrl, assetId: 'plex:460831#10', mediaType: 'video',
    contentTimeline: { rendererStartSeconds: 0, contentStartSeconds: 0, expectedEndSeconds: 3292 },
    segment: { start: 1750.2, end: 2085, fadeInMs: 150 } };
  const view = render(<VideoPlayer media={media} prebufferedVideo={video} advance={() => {}} clear={() => {}} />);
  expect(view.container.querySelector('video')).toBe(video);
  expect(play).toHaveBeenCalledTimes(1);
  expect(seek).not.toHaveBeenCalled();
  expect(video.volume).toBe(0);
  view.unmount();
  expect(video.hasAttribute('src')).toBe(false);
});

it('lets the surround settle before starting a prepared video under the curtain', () => {
  vi.useFakeTimers();
  try {
    const video = document.createElement('video');
    const play = vi.spyOn(video, 'play').mockResolvedValue();
    vi.spyOn(video, 'pause').mockImplementation(() => {});
    vi.spyOn(video, 'load').mockImplementation(() => {});
    const media = { mediaUrl: '/concert.mp4', assetId: 'plex:7#1', mediaType: 'video',
      segment: { start: 0, end: 300 } };
    const view = render(<div className="surround-frame">
      <VideoPlayer media={media} prebufferedVideo={video} advance={() => {}} clear={() => {}} />
      <div className="surround-frame__curtain--closed"/>
    </div>);
    expect(video.autoplay).toBe(false);
    expect(play).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1100);
    expect(play).toHaveBeenCalledTimes(1);
    view.unmount();
    vi.advanceTimersByTime(2000);
    expect(play).toHaveBeenCalledTimes(1);
  } finally { vi.useRealTimers(); }
});
