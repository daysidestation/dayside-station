// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('../../../frontend/src/modules/Input/hooks/useAudioProbe.js', () => ({ useAudioProbe: () => ({ workingDeviceId: null }) }));
vi.mock('../../../frontend/src/modules/Input/hooks/useNativeAudioBridge.js', () => ({ useNativeAudioBridge: () => ({ status: 'disabled', stream: null }) }));
const { CAMERA_LATE_MS, useScreenMedia } = await import('./useScreenMedia.js');

class FakeMediaStream {
  constructor(tracks = []) { this.tracks = [...tracks]; }
  getTracks() { return this.tracks; }
  getAudioTracks() { return this.tracks.filter(track => track.kind === 'audio'); }
  getVideoTracks() { return this.tracks.filter(track => track.kind === 'video'); }
}
const track = kind => ({ kind, stop: vi.fn(), getSettings: () => ({ width: 1280 }) });
const kinds = stream => stream?.getTracks().map(each => each.kind) ?? [];
let openCamera;

beforeEach(() => {
  vi.useFakeTimers();
  globalThis.MediaStream = FakeMediaStream;
  const waiting = [];
  openCamera = () => waiting.splice(0).forEach(yes => yes(new FakeMediaStream([track('video')])));
  navigator.mediaDevices = {
    addEventListener() {}, removeEventListener() {},
    enumerateDevices: async () => [{ kind: 'audioinput', deviceId: 'mic', label: 'Microphone' }, { kind: 'videoinput', deviceId: 'cam', label: 'Camera' }],
    getUserMedia: vi.fn(({ video }) => (video ? new Promise(yes => { waiting.push(yes); }) : Promise.resolve(new FakeMediaStream([track('audio')])))),
  };
});
afterEach(() => vi.useRealTimers());

it('gives the voice at once while the camera does not answer, and says so', async () => {
  const { result } = renderHook(() => useScreenMedia(null));
  await act(() => vi.advanceTimersByTimeAsync(50));
  expect(kinds(result.current.mergedStream)).toEqual(['audio']);
  expect(result.current.cameraError).toBeNull();
  await act(() => vi.advanceTimersByTimeAsync(CAMERA_LATE_MS));
  expect(result.current.cameraError).toBeTruthy();
  expect(kinds(result.current.mergedStream)).toEqual(['audio']);

  // It answers after all: once when the devices are listed, and once for the call.
  await act(async () => { openCamera(); await vi.advanceTimersByTimeAsync(50); });
  await act(async () => { openCamera(); await vi.advanceTimersByTimeAsync(50); });
  expect(kinds(result.current.mergedStream)).toEqual(['audio', 'video']);
  expect(result.current.cameraError).toBeNull();
});

it('closes the microphone when the call is over', async () => {
  const { result, unmount } = renderHook(() => useScreenMedia(null));
  await act(() => vi.advanceTimersByTimeAsync(50));
  const [voice] = result.current.mergedStream.getAudioTracks();
  unmount();
  expect(voice.stop).toHaveBeenCalled();
});
