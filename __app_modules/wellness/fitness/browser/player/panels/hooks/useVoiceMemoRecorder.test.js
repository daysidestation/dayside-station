// @vitest-environment dayside-dom
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, act, waitFor } from '@testing-library/react';
import useVoiceMemoRecorder from "./useVoiceMemoRecorder.js";

vi.mock('@/lib/api.mjs', () => ({
  DaysideAPI: vi.fn(() => Promise.resolve({ ok: true, memo: { memoId: 'test-memo' } }))
}));

vi.mock("../../../context/FitnessContext.jsx", () => ({
  useFitness: () => ({ currentMedia: null, recentlyPlayed: [], fitnessSessionInstance: null, householdId: 'hh' })
}));

vi.mock("../../../../../../../__capabilities/playback/browser/player/lib/playbackLogger.js", () => ({
  playbackLog: vi.fn()
}));

class MockMediaRecorder {
  constructor(stream) {
    this.state = 'inactive';
    this.ondataavailable = null;
    this.onstop = null;
    this.stream = stream;
    MockMediaRecorder.instances.push(this);
  }
  start() { this.state = 'recording'; }
  stop() {
    this.state = 'inactive';
    // Per-spec, MediaRecorder fires ondataavailable + onstop asynchronously.
    // We do NOT fire them here — the test fires them explicitly, exercising the
    // race where cleanup runs before onstop arrives.
  }
  fireStop() {
    this.ondataavailable?.({ data: new Blob(['chunk'], { type: 'audio/webm' }) });
    this.onstop?.();
  }
  addEventListener(evt, cb) { this['on' + evt] = cb; }
}
MockMediaRecorder.instances = [];

// Capture the hook's API from a test host component so we can poke it from tests.
function Host({ apiRef, preferredMicrophoneId }) {
  const api = useVoiceMemoRecorder({ sessionId: 'sess-1', preferredMicrophoneId, onMemoCaptured: () => {} });
  apiRef.current = api;
  return null;
}

describe('useVoiceMemoRecorder cancel flow (race with overlay unmount)', () => {
  beforeEach(() => {
    MockMediaRecorder.instances = [];
    global.MediaRecorder = MockMediaRecorder;
    global.navigator.mediaDevices = {
      getUserMedia: vi.fn().mockResolvedValue({
        getTracks: () => [{ stop: vi.fn() }]
      })
    };
    global.AudioContext = class {
      createAnalyser() { return { fftSize: 0, frequencyBinCount: 0, getByteTimeDomainData: () => {}, connect: () => {} }; }
      createMediaStreamSource() { return { connect: () => {} }; }
      close() {}
    };
    // happy-dom's FileReader does not reliably fire onloadend for Blobs;
    // provide a minimal synchronous stub so blobToBase64 resolves.
    global.FileReader = class {
      constructor() { this.result = null; this.onloadend = null; this.onerror = null; }
      readAsDataURL(blob) {
        this.result = `data:${blob.type};base64,Y2h1bms=`;
        queueMicrotask(() => this.onloadend?.());
      }
    };
  });

  it('does NOT upload audio when user cancels and overlay unmounts before onstop fires', async () => {
    const { DaysideAPI } = await import('@/lib/api.mjs');
    DaysideAPI.mockClear();

    const apiRef = { current: null };
    const { unmount } = render(React.createElement(Host, { apiRef }));

    // 1. Start recording — createsMediaRecorder mock
    await act(async () => { await apiRef.current.startRecording(); });
    expect(MockMediaRecorder.instances.length).toBe(1);
    const recorder = MockMediaRecorder.instances[0];

    // 2. User clicks X: overlay calls cancelUpload, then stopRecording, then onClose.
    //    We simulate the first two here; onClose → unmount is next.
    act(() => { apiRef.current.cancelUpload(); });
    act(() => { apiRef.current.stopRecording(); });

    // 3. Overlay's onClose fires → component unmounts → cleanup effect runs.
    unmount();

    // 4. NOW the MediaRecorder finally dispatches its queued onstop event (real-world async).
    await act(async () => {
      recorder.fireStop();
      // Let any microtasks settle
      await Promise.resolve();
    });

    // 5. The upload must NOT have happened. The cancelledRef must survive the unmount cleanup.
    expect(DaysideAPI).not.toHaveBeenCalled();
  });
  it('records again after closing a failed upload without inheriting cancellation', async () => {
    const { DaysideAPI } = await import('@/lib/api.mjs');
    DaysideAPI.mockReset().mockRejectedValueOnce(new Error('HTTP 429')).mockResolvedValue({ ok: true, memo: { memoId: 'recovered' } });
    const apiRef = { current: null };
    render(React.createElement(Host, { apiRef }));
    await act(async () => { await apiRef.current.startRecording(); });
    act(() => apiRef.current.stopRecording());
    await act(async () => MockMediaRecorder.instances[0].fireStop());
    await waitFor(() => expect(apiRef.current.hasAudioBlob).toBe(true));
    act(() => apiRef.current.cancelUpload());
    await act(async () => { await apiRef.current.startRecording(); });
    act(() => apiRef.current.stopRecording());
    await act(async () => MockMediaRecorder.instances[1].fireStop());
    await waitFor(() => expect(DaysideAPI).toHaveBeenCalledTimes(2));
  });

  it('ignores an old cancelled recorder when its stop arrives during a new recording', async () => {
    const { DaysideAPI } = await import('@/lib/api.mjs');
    DaysideAPI.mockReset().mockResolvedValue({ ok: true, memo: { memoId: 'fresh' } });
    const apiRef = { current: null };
    render(React.createElement(Host, { apiRef }));
    await act(async () => { await apiRef.current.startRecording(); });
    const old = MockMediaRecorder.instances[0];
    act(() => { apiRef.current.cancelUpload(); apiRef.current.stopRecording(); });
    await act(async () => { await apiRef.current.startRecording(); });
    await act(async () => old.fireStop());
    expect(DaysideAPI).not.toHaveBeenCalled();
    act(() => apiRef.current.stopRecording());
    await act(async () => MockMediaRecorder.instances[1].fireStop());
    await waitFor(() => expect(DaysideAPI).toHaveBeenCalledTimes(1));
  });

  // The backend stores the capture before it calls the provider, so a 502 from
  // the voice-memo route means "transcription failed", not "your memo is gone".
  // The hook has to carry that distinction to the UI, and the only place the
  // artifact lives is the error body DaysideAPI folds into its message.
  it('surfaces the durable artifact behind a failed transcription', async () => {
    const { DaysideAPI } = await import('@/lib/api.mjs');
    const body = JSON.stringify({
      ok: false,
      error: 'Transcription failed; the recording is saved and will be retried',
      artifact: { ref: 'vm_abcdefghijklmnop', state: 'retryable', audioAvailable: true },
    });
    const failure = Object.assign(new Error(`HTTP 502: Bad Gateway - ${body}`), { status: 502 });
    DaysideAPI.mockReset().mockRejectedValue(failure);

    const apiRef = { current: null };
    render(React.createElement(Host, { apiRef }));
    await act(async () => { await apiRef.current.startRecording(); });
    act(() => apiRef.current.stopRecording());
    await act(async () => MockMediaRecorder.instances[0].fireStop());

    await waitFor(() => expect(apiRef.current.savedArtifact).not.toBeNull());
    expect(apiRef.current.savedArtifact.ref).toBe('vm_abcdefghijklmnop');
    expect(apiRef.current.error.artifact.state).toBe('retryable');
    // The message the person reads must not imply the recording was lost.
    expect(apiRef.current.error.message).toMatch(/saved/i);
    expect(apiRef.current.error.retryable).toBe(true);
  });

  it('forgets a previous artifact when a new recording starts', async () => {
    const { DaysideAPI } = await import('@/lib/api.mjs');
    const body = JSON.stringify({ ok: false, artifact: { ref: 'vm_abcdefghijklmnop', state: 'retryable' } });
    DaysideAPI.mockReset().mockRejectedValue(Object.assign(new Error(`HTTP 502: Bad Gateway - ${body}`), { status: 502 }));

    const apiRef = { current: null };
    render(React.createElement(Host, { apiRef }));
    await act(async () => { await apiRef.current.startRecording(); });
    act(() => apiRef.current.stopRecording());
    await act(async () => MockMediaRecorder.instances[0].fireStop());
    await waitFor(() => expect(apiRef.current.savedArtifact).not.toBeNull());

    await act(async () => { await apiRef.current.startRecording(); });
    expect(apiRef.current.savedArtifact).toBeNull();
  });

  it('reports a plain network failure without inventing a saved recording', async () => {
    const { DaysideAPI } = await import('@/lib/api.mjs');
    DaysideAPI.mockReset().mockRejectedValue(new Error('Failed to fetch'));

    const apiRef = { current: null };
    render(React.createElement(Host, { apiRef }));
    await act(async () => { await apiRef.current.startRecording(); });
    act(() => apiRef.current.stopRecording());
    await act(async () => MockMediaRecorder.instances[0].fireStop());

    await waitFor(() => expect(apiRef.current.error).not.toBeNull());
    expect(apiRef.current.savedArtifact).toBeNull();
    expect(apiRef.current.error.artifact).toBeNull();
  });

  it('ignores cancelled recorder events while the next microphone request is pending', async () => {
    const { DaysideAPI } = await import('@/lib/api.mjs');
    DaysideAPI.mockReset().mockResolvedValue({ ok: true, memo: { memoId: 'fresh' } });
    const apiRef = { current: null };
    render(React.createElement(Host, { apiRef }));
    await act(async () => { await apiRef.current.startRecording(); });
    const old = MockMediaRecorder.instances[0];
    act(() => { apiRef.current.cancelUpload(); apiRef.current.stopRecording(); });
    let resolveMicrophone;
    navigator.mediaDevices.getUserMedia.mockImplementationOnce(() => new Promise(resolve => { resolveMicrophone = resolve; }));
    let nextStart;
    act(() => { nextStart = apiRef.current.startRecording(); });
    await act(async () => old.fireStop());
    expect(DaysideAPI).not.toHaveBeenCalled();
    await act(async () => { resolveMicrophone({ getTracks: () => [{ stop: vi.fn() }] }); await nextStart; });
    act(() => apiRef.current.stopRecording());
    await act(async () => MockMediaRecorder.instances[1].fireStop());
    await waitFor(() => expect(DaysideAPI).toHaveBeenCalledTimes(1));
  });

  // 2026-12-02: the stashed payload outlived a successful upload, so "retry"
  // re-sent a capture that already had its transcript, minting duplicate memos.
  it('drops the captured audio once it has been transcribed, so it cannot be sent twice', async () => {
    const { DaysideAPI } = await import('@/lib/api.mjs');
    DaysideAPI.mockReset().mockResolvedValue({ ok: true, memo: { memoId: 'done' } });
    const apiRef = { current: null };
    render(React.createElement(Host, { apiRef }));
    await act(async () => { await apiRef.current.startRecording(); });
    act(() => apiRef.current.stopRecording());
    await act(async () => MockMediaRecorder.instances[0].fireStop());
    await waitFor(() => expect(apiRef.current.uploading).toBe(false));
    await waitFor(() => expect(DaysideAPI).toHaveBeenCalledTimes(1));
    expect(apiRef.current.hasAudioBlob).toBe(false);
    await expect(apiRef.current.retryTranscription()).rejects.toThrow(/No audio/);
    expect(DaysideAPI).toHaveBeenCalledTimes(1);
  });

  it('measures synthetic signal and resets counters between takes', async () => {
    const { DaysideAPI } = await import('@/lib/api.mjs');
    const { playbackLog } = await import("../../../../../../../__capabilities/playback/browser/player/lib/playbackLogger.js");
    playbackLog.mockClear();
    DaysideAPI.mockReset().mockResolvedValue({ ok: true, memo: { memoId: 'synthetic' } });
    const callbacks = new Map();
    let nextFrame = 0;
    let value = 128;
    const connect = vi.fn();
    const stop = vi.fn();
    const close = vi.fn();
    const analyser = { frequencyBinCount: 256, getByteTimeDomainData: buffer => buffer.fill(value) };
    const originalRequest = global.requestAnimationFrame;
    const originalCancel = global.cancelAnimationFrame;
    global.requestAnimationFrame = callback => {
      callbacks.set(++nextFrame, callback);
      return nextFrame;
    };
    global.cancelAnimationFrame = frame => callbacks.delete(frame);
    global.AudioContext = class {
      state = 'running';
      createAnalyser() { return analyser; }
      createMediaStreamSource() { return { connect }; }
      close() { close(); }
    };
    navigator.mediaDevices.getUserMedia
      .mockRejectedValueOnce(new Error('Synthetic input unavailable'))
      .mockResolvedValue({ getTracks: () => [{ stop, label: 'fixture-input-label' }] });
    const sample = (count, byte) => {
      value = byte;
      for (let i = 0; i < count; i += 1) {
        const [id, callback] = callbacks.entries().next().value;
        callbacks.delete(id);
        callback();
      }
    };
    const apiRef = { current: null };
    const { unmount } = render(React.createElement(Host, { apiRef, preferredMicrophoneId: 'fixture-input-id' }));
    try {
      await act(async () => apiRef.current.startRecording());
      act(() => { sample(17, 128); sample(3, 132); });
      act(() => apiRef.current.stopRecording());
      await act(async () => MockMediaRecorder.instances[0].fireStop());
      expect(DaysideAPI.mock.calls[0][1].signalQuality).toBe('present');
      await act(async () => apiRef.current.startRecording());
      act(() => sample(10, 128));
      act(() => apiRef.current.stopRecording());
      await act(async () => MockMediaRecorder.instances[1].fireStop());
      expect(DaysideAPI.mock.calls[1][1].signalQuality).toBe('quiet');
      await act(async () => apiRef.current.startRecording());
      act(() => apiRef.current.cancelUpload());
      await act(async () => MockMediaRecorder.instances[2].fireStop());
      expect(DaysideAPI).toHaveBeenCalledTimes(2);
      expect(stop).toHaveBeenCalledTimes(3);
      expect(close).toHaveBeenCalledTimes(3);
      expect(connect.mock.calls).toEqual([[analyser], [analyser], [analyser]]);
      expect(callbacks.size).toBe(0);
      const signals = playbackLog.mock.calls
        .map(([, payload]) => payload)
        .filter(payload => payload.event === 'recording-signal');
      expect(signals).toEqual([
        { event: 'recording-signal', frames: 20, peak: 0.03125, active: 3, running: true,
          requestedInput: 'preferred', inputMode: 'fallback', quality: 'present', muted: false, ended: false },
        { event: 'recording-signal', frames: 10, peak: 0, active: 0, running: true,
          requestedInput: 'preferred', inputMode: 'preferred', quality: 'quiet', muted: false, ended: false },
        { event: 'recording-signal', frames: 0, peak: 0, active: 0, running: true,
          requestedInput: 'preferred', inputMode: 'preferred', quality: 'unknown', muted: false, ended: false }
      ]);
      expect(JSON.stringify(playbackLog.mock.calls)).not.toContain('fixture-input');
    } finally {
      unmount();
      global.requestAnimationFrame = originalRequest;
      global.cancelAnimationFrame = originalCancel;
    }
  });

  it.each([true, false])('discards stale acquisition even when it resolves first: %s', async (oldFirst) => {
    const { DaysideAPI } = await import('@/lib/api.mjs');
    DaysideAPI.mockReset().mockResolvedValue({ ok: true, memo: { memoId: 'new' } });
    const stopOld = vi.fn();
    const stopNew = vi.fn();
    const oldStream = { getTracks: () => [{ stop: stopOld }] };
    const newStream = { getTracks: () => [{ stop: stopNew }] };
    let resolveOld, resolveNew;
    navigator.mediaDevices.getUserMedia
      .mockImplementationOnce(() => new Promise(resolve => { resolveOld = resolve; }))
      .mockImplementationOnce(() => new Promise(resolve => { resolveNew = resolve; }));
    const apiRef = { current: null };
    render(React.createElement(Host, { apiRef }));
    let startOld, startNew;
    act(() => { startOld = apiRef.current.startRecording(); });
    act(() => apiRef.current.cancelUpload());
    act(() => { startNew = apiRef.current.startRecording(); });
    const resolveA = async () => act(async () => { resolveOld(oldStream); await startOld; });
    const resolveB = async () => act(async () => { resolveNew(newStream); await startNew; });
    if (oldFirst) {
      await resolveA();
      await resolveB();
    } else {
      await resolveB();
      await resolveA();
    }
    expect(stopOld).toHaveBeenCalledTimes(1);
    expect(stopNew).not.toHaveBeenCalled();
    expect(MockMediaRecorder.instances).toHaveLength(1);
    expect(MockMediaRecorder.instances[0].stream).toBe(newStream);
    act(() => apiRef.current.stopRecording());
    await act(async () => MockMediaRecorder.instances[0].fireStop());
    expect(stopNew).toHaveBeenCalledTimes(1);
    expect(DaysideAPI).toHaveBeenCalledTimes(1);
  });

  it('stamps the stop before delayed recorder events and blob conversion, redacts both 500 logs', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1000);
    const { DaysideAPI } = await import('@/lib/api.mjs');
    const { playbackLog } = await import("../../../../../../../__capabilities/playback/browser/player/lib/playbackLogger.js");
    playbackLog.mockClear();
    const failure = Object.assign(new Error('HTTP 500 - {"memo":{"transcriptClean":"private-fixture"}}'), { status: 500 });
    DaysideAPI.mockReset().mockRejectedValue(failure);
    let finish;
    global.FileReader = class {
      readAsDataURL() { finish = () => { this.result = 'synthetic'; this.onloadend(); }; }
    };
    const apiRef = { current: null };
    const { unmount } = render(React.createElement(Host, { apiRef }));
    try {
      await act(async () => apiRef.current.startRecording());
      vi.setSystemTime(300999);
      act(() => apiRef.current.stopRecording());
      vi.setSystemTime(301123);
      act(() => MockMediaRecorder.instances[0].fireStop());
      vi.setSystemTime(302000);
      await act(async () => finish());
      await act(async () => { await expect(apiRef.current.retryTranscription()).rejects.toThrow(); });
      const logs = playbackLog.mock.calls.map(([, p]) => p);
      expect(JSON.stringify(logs)).not.toContain('private-fixture');
      for (const event of ['recording-upload-error', 'retry-transcription-error']) {
        expect(logs.find(p => p.event === event)).toEqual({ event, status: 500, code: 'upload_failed', artifactRef: null });
      }
      expect(DaysideAPI.mock.calls[0][1]).toMatchObject({ startedAt: 1000, endedAt: 300999 });
      expect(DaysideAPI.mock.calls[1][1]).toEqual(DaysideAPI.mock.calls[0][1]);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      unmount();
      vi.useRealTimers();
    }
  });

  it('reports a fixed acquisition error without logging the browser message', async () => {
    const { playbackLog } = await import("../../../../../../../__capabilities/playback/browser/player/lib/playbackLogger.js");
    playbackLog.mockClear();
    navigator.mediaDevices.getUserMedia.mockRejectedValue(new Error('Unavailable fixture-private-input'));
    const apiRef = { current: null };
    render(React.createElement(Host, { apiRef }));
    await act(async () => apiRef.current.startRecording());
    expect(apiRef.current.error.code).toBe('mic_access_denied');
    expect(JSON.stringify(playbackLog.mock.calls)).not.toContain('fixture-private-input');
  });

});
