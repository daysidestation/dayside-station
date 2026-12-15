// @vitest-environment dayside-dom
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { PreviewContext } from '@/modules/AppContainer/PreviewContext.js';
import { useAudioRecorder } from './useAudioRecorder.js';
import { useChunkUploader } from './useChunkUploader.js';

vi.mock('./chunkDb.js', () => ({
  putChunk: vi.fn(async () => {}),
  markChunkUploaded: vi.fn(async () => {}),
  getChunksForSession: vi.fn(async () => []),
  purgeExpired: vi.fn(async () => 0),
}));

class FakeMediaRecorder {
  state = 'inactive';
  start() {
    this.state = 'recording';
  }
  stop() {
    this.state = 'inactive';
  }
  requestData() {}
}

function previewWrapper(preview) {
  return function Wrapper({ children }) {
    return <PreviewContext.Provider value={preview}>{children}</PreviewContext.Provider>;
  };
}

let getUserMedia;
let fetch;
let sendBeacon;

beforeEach(() => {
  getUserMedia = vi.fn(async () => {
    const track = { kind: 'audio', stop: vi.fn(), addEventListener: vi.fn() };
    return { getTracks: () => [track], getAudioTracks: () => [track] };
  });
  vi.stubGlobal('MediaRecorder', FakeMediaRecorder);
  global.navigator.mediaDevices = { getUserMedia };
  sendBeacon = vi.fn();
  global.navigator.sendBeacon = sendBeacon;
  // The audio bridge is never there, so a real start falls back to getUserMedia.
  vi.stubGlobal('WebSocket', class {
    constructor() {
      setTimeout(() => this.onerror?.(), 0);
    }
    close() {}
  });
  vi.stubGlobal('AudioContext', class {
    state = 'running';
    createAnalyser() {
      return { fftSize: 256, frequencyBinCount: 128, getByteTimeDomainData: () => {} };
    }
    createMediaStreamSource() {
      return { connect: () => {} };
    }
    close() {
      return Promise.resolve();
    }
  });
  fetch = vi.fn(async () => Response.json({ ok: true }));
  vi.stubGlobal('fetch', fetch);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('an app shown in an admin preview', () => {
  it('never opens the microphone', async () => {
    const wrapper = previewWrapper(true);
    const { result, unmount } = renderHook(() => useAudioRecorder({ onChunk: vi.fn() }), { wrapper });
    await act(async () => {
      await result.current.startRecording();
      await result.current.reconnect();
    });
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(result.current.isRecording).toBe(false);
    unmount();
  });

  it('never uploads a recording', async () => {
    const wrapper = previewWrapper(true);
    const hook = () => useChunkUploader({ sessionId: 'session-1', week: '2026-W01' });
    const { result, unmount } = renderHook(hook, { wrapper });
    const blob = { arrayBuffer: async () => Uint8Array.from([1, 2, 3]).buffer, size: 3 };
    await act(async () => {
      await result.current.enqueue({ seq: 0, blob });
      result.current.flushNow();
      result.current.beaconFlush();
    });
    expect(fetch).not.toHaveBeenCalled();
    expect(sendBeacon).not.toHaveBeenCalled();
    unmount();
  });

  it('records outside a preview', async () => {
    const wrapper = previewWrapper(false);
    const { result, unmount } = renderHook(() => useAudioRecorder({ onChunk: vi.fn() }), { wrapper });
    await act(async () => {
      await result.current.startRecording();
    });
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(result.current.isRecording).toBe(true);
    unmount();
  });

  it('uploads outside a preview', async () => {
    const wrapper = previewWrapper(false);
    const hook = () => useChunkUploader({ sessionId: 'session-1', week: '2026-W01' });
    const { result, unmount } = renderHook(hook, { wrapper });
    const blob = { arrayBuffer: async () => Uint8Array.from([1, 2, 3]).buffer, size: 3 };
    await act(async () => {
      await result.current.enqueue({ seq: 0, blob });
    });
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    unmount();
  });
});
