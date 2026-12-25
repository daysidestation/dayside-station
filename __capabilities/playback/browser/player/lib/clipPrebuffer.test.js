import { describe, expect, it, vi } from 'vitest';
import { createClipPrebuffer } from './clipPrebuffer.js';

const clip = { contentId: 'plex:42#3', format: 'video', segment: { start: 102.4, end: 211 } };
const info = { mediaType: 'video', mediaUrl: '/api/v1/proxy/plex/library/parts/42/123/file.mp4' };
function setup() {
  const video = { pause: vi.fn(), load: vi.fn(), removeAttribute: vi.fn(), readyState: 3, currentTime: 0 };
  const resolve = vi.fn(async () => info);
  return { video, resolve, slot: createClipPrebuffer(resolve, () => video) };
}
describe('next Plex clip', () => {
  it('resolves at 15s and buffers at 5s without starting playback, then hands off once', async () => {
    const { slot, resolve, video } = setup();
    await slot.update(clip, 16);
    expect(resolve).not.toHaveBeenCalled();
    await slot.update(clip, 15);
    expect(video.src).toBeUndefined();
    await slot.update(clip, 5);
    await slot.update(clip, 2);
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(video.src).toBe(info.mediaUrl);
    expect(video.currentTime).toBe(102.4);
    expect(video.preload).toBe('auto');
    expect(slot.take(clip)).toEqual({ info, video });
    expect(slot.take(clip)).toBeNull();
    slot.clear();
    expect(video.pause).not.toHaveBeenCalled();
  });
  it('rejects different quality, timestamps and stale queue entries', async () => {
    const { slot, video } = setup();
    await slot.update(clip, 4);
    expect(slot.take({ ...clip, maxResolution: '720p' })).toBeNull();
    expect(slot.take({ ...clip, seconds: 160 })).toBeNull();
    await slot.update(null, 3);
    expect(video.removeAttribute).toHaveBeenCalledWith('src');
    expect(slot.take(clip)).toBeNull();
  });
  it('cancels pending work and never stages a stale result', async () => {
    const { slot, resolve, video } = setup();
    const pending = slot.update(clip, 4);
    slot.clear();
    await pending;
    expect(resolve.mock.calls[0][0].signal.aborted).toBe(true);
    expect(video.src).toBeUndefined();
  });
  it('falls back on failure and never creates a second HLS or DASH engine', async () => {
    const { slot, resolve, video } = setup();
    resolve.mockResolvedValueOnce({ ...info, mediaType: 'hls_video' });
    await slot.update(clip, 4);
    expect(video.src).toBeUndefined();
    expect(slot.take(clip)).toBeNull();
    slot.clear();
    resolve.mockRejectedValueOnce(new Error('offline'));
    await slot.update(clip, 4);
    expect(slot.take(clip)).toBeNull();
  });
});

describe('next family video', () => {
  const home = { contentId: 'immich:abc#clip', format: 'video', mediaUrl: '/api/v1/proxy/immich/assets/abc/video/playback', segment: { start: 135, end: 160 } };
  it('buffers the file the queue item names, at its start, asking the server nothing', async () => {
    const { slot, resolve, video } = setup();
    await slot.update(home, 1);
    expect(resolve).not.toHaveBeenCalled();
    expect(video.src).toBe(home.mediaUrl);
    expect(video.currentTime).toBe(135);
    expect(slot.take(home)?.video).toBe(video);
  });
  it('starts a whole video at zero and is dropped when it is not ready in time', async () => {
    const { slot, video } = setup();
    const whole = { ...home, segment: undefined };
    await slot.update(whole, 1);
    expect(video.currentTime).toBe(0);
    video.readyState = 1;
    expect(slot.take(whole)).toBeNull();
    expect(video.removeAttribute).toHaveBeenCalledWith('src');
  });
  it('leaves photos and other streams alone', async () => {
    const { slot, video } = setup();
    await slot.update({ ...home, format: 'image' }, 1);
    await slot.update({ ...home, format: 'hls_video' }, 1);
    expect(video.src).toBeUndefined();
  });
});
