// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useWebcamStream } from './useWebcamStream.js';

class FakeMediaStream {
  constructor(tracks = []) { this.tracks = [...tracks]; }
  getTracks() { return this.tracks; }
  getVideoTracks() { return this.tracks.filter(track => track.kind === 'video'); }
}
const camera = () => new FakeMediaStream([{ kind: 'video', stop: vi.fn(), getSettings: () => ({ width: 1280 }) }]);

describe('useWebcamStream', () => {
  beforeEach(() => { globalThis.MediaStream = FakeMediaStream; });

  it('releases a TV capture that arrives after the call view has left', async () => {
    let resolve;
    const stream = camera();
    navigator.mediaDevices = { getUserMedia: vi.fn(() => new Promise(yes => { resolve = yes; })) };
    const { unmount } = renderHook(() => useWebcamStream('camera-id'));
    await waitFor(() => expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalled());
    unmount();
    await act(async () => resolve(stream));
    expect(stream.getVideoTracks()[0].stop).toHaveBeenCalledOnce();
  });

  it('takes the camera at any size when it refuses every tier, and never asks for a microphone', async () => {
    navigator.mediaDevices = { getUserMedia: vi.fn(async ({ video }) => {
      if (video.width) throw new DOMException('too large', 'OverconstrainedError');
      return camera();
    }) };
    const { result } = renderHook(() => useWebcamStream('camera-id'));
    await waitFor(() => expect(result.current.stream).not.toBeNull());
    expect(navigator.mediaDevices.getUserMedia.mock.calls.every(([asked]) => asked.audio === false)).toBe(true);
  });
});
