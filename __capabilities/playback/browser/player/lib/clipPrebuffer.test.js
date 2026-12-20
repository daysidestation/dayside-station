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
