import { summarizeSignal } from './memoSignal.js';
import { useCallback, useEffect, useRef, useState } from 'react';
import { DaysideAPI } from '@/lib/api.mjs';
import { playbackLog } from "../../../../../../../__capabilities/playback/browser/contracts.mjs";
import { useFitness } from "../../../context/FitnessContext.jsx";

const blobToBase64 = (blob) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onloadend = () => resolve(reader.result);
  reader.onerror = reject;
  reader.readAsDataURL(blob);
});

const resolveAudioConstraints = (preferredMicrophoneId) => {
  if (!preferredMicrophoneId || preferredMicrophoneId === 'default') {
    return true;
  }
  return { deviceId: { exact: preferredMicrophoneId } };
};

/**
 * Resolve playback state from various player API shapes.
 * Handles: getPlaybackState(), getMediaController(), and native .paused property.
 * @param {Object} api - Player API object
 * @returns {Object|null} - { isPaused: boolean } or null
 */
export const resolvePlaybackState = (api) => {
  if (!api) return null;

  // Priority 1: Direct getPlaybackState() method
  const direct = api.getPlaybackState?.();
  if (direct) return direct;

  // Priority 2: MediaController API
  const controller = api.getMediaController?.();
  const controllerState = controller?.getPlaybackState?.() || controller?.transport?.getPlaybackState?.();
  if (controllerState) return controllerState;

  // Priority 3: Native video element .paused property
  if (typeof api.paused === 'boolean') {
    return { isPaused: api.paused };
  }

  return null;
};

/**
 * THE SENTENCE A PERSON IS ALLOWED TO SEE.
 *
 * `DaysideAPI` throws `HTTP <status>: <statusText> - <body>`, and when the
 * failure came from a PROXY rather than from us, that body is an entire HTML
 * error page. It was taken as the message verbatim and rendered — which is how
 * a spent OpenAI balance ended up painting a wall of stylesheet text over
 * somebody's workout. (Measured 2026-09-09: `credit_balance_exhausted` ->
 * upstream 429 -> gateway 502 -> `HTTP 502: Bad Gateway - <!DOCTYPE html>...`,
 * the whole page, straight into the overlay.)
 *
 * A provider's words are never the user's words. Unless a message is short and
 * plainly prose — no markup, no JSON body, no `HTTP <status>` envelope — the
 * caller's own fallback is used instead. Erring toward the fallback is the
 * right way to be wrong: a generic sentence someone can act on beats a
 * specific one they cannot.
 */
const MAX_HUMAN_MESSAGE = 160;

export const humanMessage = (raw, fallback) => {
  if (typeof raw !== 'string') return fallback;
  const text = raw.trim();
  if (!text || text.length > MAX_HUMAN_MESSAGE) return fallback;
  if (/[<>{}]/.test(text)) return fallback;
  if (/^\s*HTTP\s+\d{3}\b/i.test(text)) return fallback;
  return text;
};

/** Statuses that mean the request never reached us, or never came back. */
const GATEWAY_STATUSES = new Set([502, 503, 504]);

/**
 * What went wrong, in the terms the person in front of the screen cares about.
 *
 * A gateway status is NOT "your recording is gone": the capture is persisted
 * before transcription is attempted, so the honest thing to say is that the
 * transcriber is unreachable — not that the memo failed. The wording claims
 * only what is known.
 */
export const uploadFailureCopy = (err) => {
  const fromField = Number(err?.status);
  const fromMessage = Number(/^\s*HTTP\s+(\d{3})\b/i.exec(String(err?.message ?? ''))?.[1]);
  const status = Number.isFinite(fromField) && fromField ? fromField
    : (Number.isFinite(fromMessage) ? fromMessage : null);
  if (GATEWAY_STATUSES.has(status)) {
    return {
      code: 'transcriber_unreachable',
      message: "The transcriber didn't answer. Your recording is kept.",
    };
  }
  return { code: 'upload_failed', message: "That memo didn't save. Try again in a moment." };
};

const normalizeRecorderError = (err, fallbackMessage = 'Recorder error', code = 'recorder_error', retryable = false, artifact = null) => {
  const message = humanMessage(err instanceof Error ? err.message : null, fallbackMessage);
  return {
    code,
    message,
    retryable,
    // The backend persists the capture BEFORE transcribing it, so a failure
    // here is not the end of the recording. When the response names an
    // artifact, the UI must say so — "failed" and "lost" are different words.
    artifact,
    error: err instanceof Error ? err : new Error(String(err || fallbackMessage))
  };
};

/**
 * DaysideAPI throws `HTTP <status>: <statusText> - <body>` for a non-2xx, so
 * the structured body a failed voice-memo upload returns (the artifact ref and
 * its lifecycle state) is only reachable by parsing it back out. Parsed here,
 * in the one consumer that needs it, rather than by changing the shared client.
 */
const parseApiErrorBody = (err) => {
  const message = typeof err?.message === 'string' ? err.message : '';
  const start = message.indexOf('{');
  if (start === -1) return null;
  try {
    return JSON.parse(message.slice(start));
  } catch (_) {
    return null;
  }
};

/** What the person is told when transcription fails but the recording did not. */
const artifactMessage = (artifact) => {
  if (artifact?.state === 'retryable') {
    return "Transcription is unavailable right now — your recording is saved and will be transcribed automatically.";
  }
  return 'Transcription failed. Your recording is saved and can be retried.';
};

// Maximum recording duration: 5 minutes
const MAX_RECORDING_MS = 5 * 60 * 1000;

// API errors can include a response body containing the entire memo.
const failureFields = (err, code, artifact) => ({
  status: Number.isInteger(err?.status) && err.status >= 400 && err.status <= 599 ? err.status : null,
  code,
  artifactRef: typeof artifact?.ref === 'string' && /^vm_[a-zA-Z0-9]{16}$/.test(artifact.ref) ? artifact.ref : null,
});

/**
 * Pause media player if it's currently playing.
 * Handles multiple API shapes: direct pause(), getMediaController().pause().
 * @param {Object} playerRef - React ref to player
 * @param {Object} wasPlayingRef - React ref to track if we should resume later
 */
export const pauseMediaIfNeeded = (playerRef, wasPlayingRef) => {
  const api = playerRef?.current;
  if (!api) {
    wasPlayingRef.current = false;
    return;
  }

  const playbackState = resolvePlaybackState(api);
  const isPlaying = playbackState && playbackState.isPaused === false;

  if (!isPlaying) {
    wasPlayingRef.current = false;
    return;
  }

  // Mark that we paused it (so we can resume later)
  wasPlayingRef.current = true;

  // Try multiple pause APIs
  if (typeof api.pause === 'function') {
    api.pause();
    return;
  }

  // Fallback: MediaController API
  const controller = api.getMediaController?.();
  if (typeof controller?.pause === 'function') {
    controller.pause();
    return;
  }
};

/**
 * Resume media player if we previously paused it.
 * Handles multiple API shapes: direct play(), getMediaController().play().
 * @param {Object} playerRef - React ref to player
 * @param {Object} wasPlayingRef - React ref tracking if we paused it
 */
export const resumeMediaIfNeeded = (playerRef, wasPlayingRef) => {
  if (!wasPlayingRef.current) return;

  const api = playerRef?.current;
  if (!api) {
    wasPlayingRef.current = false;
    return;
  }

  // Reset the flag
  wasPlayingRef.current = false;

  // Try multiple play APIs
  if (typeof api.play === 'function') {
    api.play();
    return;
  }

  // Fallback: MediaController API
  const controller = api.getMediaController?.();
  if (typeof controller?.play === 'function') {
    controller.play();
    return;
  }
};

const useVoiceMemoRecorder = ({
  sessionId,
  playerRef,
  preferredMicrophoneId,
  onMemoCaptured,
  onError,
  onStateChange,
  onLevel,
  onPauseMusic,
  onResumeMusic: _onResumeMusic
} = {}) => {
  const fitnessCtx = useFitness();
  const logVoiceMemo = useCallback((event, payload = {}, options = {}) => {
    playbackLog('voice-memo', {
      event,
      ...payload
    }, {
      level: options.level || 'info',
      context: {
        source: 'VoiceMemoRecorder',
        sessionId: sessionId || null,
        ...(options.context || {})
      },
      tags: options.tags || undefined
    });
  }, [sessionId]);

  const mediaRecorderRef = useRef(null);
  const chunksRef = useRef([]);
  const streamRef = useRef(null);
  const audioContextRef = useRef(null);
  const analyserRef = useRef(null);
  const levelDataRef = useRef(null);
  const levelRafRef = useRef(null);
  const lastLevelAtRef = useRef(0);
  const signalRef = useRef(null);
  const recordingStartTimeRef = useRef(null);
  const recordingEndTimeRef = useRef(null);
  const wasPlayingBeforeRecordingRef = useRef(false);
  const durationIntervalRef = useRef(null);
  const lastStateRef = useRef(null);
  const abortControllerRef = useRef(null);
  const cancelledRef = useRef(false);
  const acquisitionRef = useRef(null);
  const lastAudioPayloadRef = useRef(null);
  const retryAbortRef = useRef(null);

  const savedArtifactRef = useRef(null);
  const [savedArtifact, setSavedArtifact] = useState(null);
  const [isRecording, setIsRecording] = useState(false);
  const [recordingDuration, setRecordingDuration] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState(null);

  const emitState = useCallback((state, detail) => {
    if (typeof onStateChange === 'function') {
      try {
        onStateChange(state, detail);
      } catch (_) {
        // ignore consumer errors
      }
    }
    if (lastStateRef.current !== state) {
      logVoiceMemo('recorder-state', { state }, { level: 'debug' });
      lastStateRef.current = state;
    }
  }, [logVoiceMemo, onStateChange]);

  const emitLevel = useCallback((level) => {
    if (typeof onLevel === 'function') {
      try {
        onLevel(level);
      } catch (_) {
        // ignore consumer errors
      }
    }
  }, [onLevel]);

  const emitError = useCallback((err, fallbackMessage, code, retryable = false, artifact = null) => {
    const normalized = normalizeRecorderError(err, fallbackMessage, code, retryable, artifact);
    setError(normalized);
    emitState('error', normalized);
    logVoiceMemo('recorder-error', failureFields(err, code, artifact), { level: 'warn' });
    if (typeof onError === 'function') {
      try {
        onError(normalized);
      } catch (_) {
        // ignore consumer errors
      }
    }
    return normalized;
  }, [emitState, logVoiceMemo, onError]);

  const clearDurationTimer = useCallback(() => {
    if (durationIntervalRef.current) {
      clearInterval(durationIntervalRef.current);
      durationIntervalRef.current = null;
    }
  }, []);

  const cleanupStream = useCallback(() => {
    const measurement = signalRef.current;
    if (measurement && !measurement.quality) {
      const tracks = streamRef.current?.getTracks() || [];
      measurement.quality = summarizeSignal(
        measurement.frames, measurement.peak, measurement.active,
        audioContextRef.current?.state === 'running' && measurement.running
      );
      logVoiceMemo('recording-signal', {
        ...measurement,
        muted: tracks.some(track => track.muted),
        ended: tracks.some(track => track.readyState === 'ended')
      });
    }
    if (levelRafRef.current) {
      cancelAnimationFrame(levelRafRef.current);
      levelRafRef.current = null;
    }
    lastLevelAtRef.current = 0;
    if (audioContextRef.current) {
      try {
        audioContextRef.current.close();
      } catch (_) {
        // ignore
      }
      audioContextRef.current = null;
    }
    analyserRef.current = null;
    levelDataRef.current = null;
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch (_) {
          // ignore
        }
      });
      streamRef.current = null;
    }
  }, [logVoiceMemo]);

  const LEVEL_SAMPLE_INTERVAL_MS = 70; // ~14 fps
  const UPLOAD_TIMEOUT_MS = 15000;

  const startLevelMonitor = useCallback((stream) => {
    if (!stream) return;
    try {
      logVoiceMemo('recorder-level-start', {}, { level: 'debug' });
      const audioContext = new AudioContext();
      audioContextRef.current = audioContext;
      const analyser = audioContext.createAnalyser();
      analyser.fftSize = 256;
      const source = audioContext.createMediaStreamSource(stream);
      source.connect(analyser);
      const bufferLength = analyser.frequencyBinCount;
      const dataArray = new Uint8Array(bufferLength);

      audioContextRef.current = audioContext;
      analyserRef.current = analyser;
      levelDataRef.current = dataArray;

      const sample = () => {
        const analyserNode = analyserRef.current;
        const buf = levelDataRef.current;
        if (!analyserNode || !buf) return;
        if (audioContext.state !== 'running' || !buf.length) {
          signalRef.current.running = false;
          levelRafRef.current = requestAnimationFrame(sample);
          return;
        }
        analyserNode.getByteTimeDomainData(buf);
        let sumSquares = 0;
        for (let i = 0; i < buf.length; i += 1) {
          const centered = (buf[i] - 128) / 128;
          sumSquares += centered * centered;
        }
        const rms = Math.sqrt(sumSquares / buf.length);
        const measurement = signalRef.current;
        measurement.frames += 1;
        measurement.peak = Math.max(measurement.peak, rms);
        if (rms >= 0.01) measurement.active += 1;

        // Logarithmic scaling for perceptual loudness
        // Maps typical speech range (-60dB to 0dB) to 0-1
        const MIN_DB = -60;
        const MAX_DB = 0;
        const db = rms > 0 ? 20 * Math.log10(rms) : MIN_DB;
        const normalized = (db - MIN_DB) / (MAX_DB - MIN_DB);
        const level = Math.max(0, Math.min(1, normalized));

        const now = performance.now();
        if (now - lastLevelAtRef.current >= LEVEL_SAMPLE_INTERVAL_MS) {
          lastLevelAtRef.current = now;
          emitLevel(level);
        }
        levelRafRef.current = requestAnimationFrame(sample);
      };

      levelRafRef.current = requestAnimationFrame(sample);
    } catch (_) {
      logVoiceMemo('recorder-level-error', { reason: 'metering-failed' }, { level: 'warn' });
      // ignore metering failures; recording can proceed without VU
    }
  }, [emitLevel, logVoiceMemo, onLevel]);

  const handleRecordingStop = useCallback(async () => {
    // Guard: If already cancelled, discard chunks and exit
    if (cancelledRef.current) {
      logVoiceMemo('recording-stop-cancelled', {
        chunksDiscarded: chunksRef.current.length,
        reason: 'user_cancel'
      });
      chunksRef.current = [];
      cancelledRef.current = false;
      return;
    }

    if (!chunksRef.current.length) return;

    cleanupStream();
    const signalQuality = signalRef.current?.quality || 'unknown';
    logVoiceMemo('recording-stop', { chunks: chunksRef.current.length });

    const startedAt = recordingStartTimeRef.current ?? Date.now();
    const endedAt = Math.min(recordingEndTimeRef.current ?? Date.now(), startedAt + MAX_RECORDING_MS);
    const blob = new Blob(chunksRef.current, { type: 'audio/webm' });
    chunksRef.current = [];

    // Create abort controller for this upload
    abortControllerRef.current = new AbortController();
    const { signal } = abortControllerRef.current;

    let timedOut = false;
    let timeoutId;
    const timeoutPromise = new Promise((_, reject) => {
      timeoutId = setTimeout(() => {
        timedOut = true;
        reject(new Error('Processing timed out'));
      }, UPLOAD_TIMEOUT_MS);
    });

    try {
      setUploading(true);
      emitState('processing');
      const base64 = await blobToBase64(blob);

      // Check if aborted during base64 conversion
      if (signal.aborted) {
        logVoiceMemo('recording-upload-aborted', { reason: 'user_cancel', phase: 'base64' });
        return;
      }

      const payload = {
        audioBase64: base64,
        signalQuality,
        mimeType: blob.type,
        sessionId: sessionId || null,
        startedAt, endedAt,
        context: {
          currentShow: fitnessCtx?.currentMedia?.showName || fitnessCtx?.currentMedia?.grandparentTitle,
          currentEpisode: fitnessCtx?.currentMedia?.title,
          recentShows: fitnessCtx?.recentlyPlayed?.map(item => item.showName || item.grandparentTitle),
          activeUsers: fitnessCtx?.fitnessSessionInstance?.roster?.map(p => p.name),
          householdId: fitnessCtx?.householdId
        }
      };

      // Stash payload immediately so retry works even if upload fails
      lastAudioPayloadRef.current = payload;

      const resp = await Promise.race([
        DaysideAPI('api/v1/fitness/voice_memo', payload, 'POST'),
        timeoutPromise
      ]);

      // Check if aborted during API call
      if (signal.aborted) {
        logVoiceMemo('recording-upload-aborted', { reason: 'user_cancel', phase: 'api' });
        return;
      }

      if (!resp?.ok) {
        emitError(resp?.error || 'Transcription failed', 'Transcription failed', 'transcription_failed', true);
        return;
      }
      if (resp.artifact) {
        savedArtifactRef.current = resp.artifact;
        setSavedArtifact(resp.artifact);
      }
      if (timedOut) {
        emitError(new Error('Processing timed out'), 'Processing timed out', 'processing_timeout', true);
        return;
      }

      const memo = resp.memo || null;
      // The capture has its transcript: the stashed copy is now only a way to
      // send the same recording twice (2026-12-02, one memo became three).
      if (memo) lastAudioPayloadRef.current = null;

      // Final abort check before triggering callback
      if (signal.aborted) {
        logVoiceMemo('recording-callback-suppressed', {
          reason: 'overlay_closed',
          memoId: memo?.memoId
        });
        return;
      }

      if (memo && onMemoCaptured) {
        onMemoCaptured(memo);
      }
      if (memo) {
        logVoiceMemo('recording-upload-complete', { memoId: memo.memoId || null, durationMs: payload?.endedAt - payload?.startedAt });
      } else {
        logVoiceMemo('recording-upload-complete', { memoId: null, durationMs: payload?.endedAt - payload?.startedAt });
      }
      emitState('ready');
    } catch (err) {
      // Don't emit error if aborted
      if (signal.aborted) {
        logVoiceMemo('recording-upload-aborted', { reason: 'user_cancel', phase: 'error' });
        return;
      }
      // A 502 from the voice-memo route means the provider failed AFTER the
      // capture was safely stored; the body names the artifact. Report that,
      // not a bare "Upload failed" that implies the recording is gone.
      const artifact = parseApiErrorBody(err)?.artifact || null;
      if (artifact) {
        savedArtifactRef.current = artifact;
        setSavedArtifact(artifact);
      }
      // No artifact in the body means the failure never reached our route — a
      // gateway gave up, or the request did. Say which, calmly, and never
      // repeat whatever that gateway put in its body.
      const failure = uploadFailureCopy(err);
      emitError(
        artifact ? new Error(artifactMessage(artifact)) : new Error(failure.message),
        timedOut ? 'Processing timed out' : failure.message,
        artifact ? 'transcription_failed_capture_saved' : (timedOut ? 'processing_timeout' : failure.code),
        true,
        artifact
      );
      logVoiceMemo('recording-upload-error', failureFields(err,
        timedOut ? 'processing_timeout' : failure.code, artifact), { level: 'warn' });
    } finally {
      clearTimeout(timeoutId);
      setUploading(false);
      abortControllerRef.current = null;
    }
  }, [
    cleanupStream, emitError, emitState, logVoiceMemo, onMemoCaptured, sessionId,
    fitnessCtx?.currentMedia?.grandparentTitle, fitnessCtx?.currentMedia?.showName,
    fitnessCtx?.currentMedia?.title, fitnessCtx?.fitnessSessionInstance?.roster,
    fitnessCtx?.householdId, fitnessCtx?.recentlyPlayed,
  ]);

  const startRecording = useCallback(async () => {
    const acquisition = {};
    acquisitionRef.current = acquisition;
    // Invalidate queued events from the previous recorder before awaiting the
    // microphone. The next recorder may not exist yet when old stop events arrive.
    mediaRecorderRef.current = null;
    // Cancellation belongs to the previous capture, not the next memo.
    cancelledRef.current = false;
    setError(null);
    lastAudioPayloadRef.current = null;
    savedArtifactRef.current = null;
    setSavedArtifact(null);
    emitState('requesting');
    emitLevel(null);
    pauseMediaIfNeeded(playerRef, wasPlayingBeforeRecordingRef);
    // Also pause music player
    if (typeof onPauseMusic === 'function') {
      try { onPauseMusic(); } catch (_) { /* ignore */ }
    }
    const requestedInput = resolveAudioConstraints(preferredMicrophoneId) === true ? 'default' : 'preferred';
    signalRef.current = { frames: 0, peak: 0, active: 0, running: true, requestedInput, inputMode: requestedInput };
    logVoiceMemo('recording-start-request', { requestedInput });
    try {
      const audioConstraints = resolveAudioConstraints(preferredMicrophoneId);
      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });
      } catch (primaryError) {
        if (acquisitionRef.current !== acquisition) return;
        if (audioConstraints !== true) {
          signalRef.current.inputMode = 'fallback';
          stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        } else {
          throw primaryError;
        }
      }
      if (acquisitionRef.current !== acquisition) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      streamRef.current = stream;
      const recorder = new MediaRecorder(stream, { mimeType: 'audio/webm' });
      mediaRecorderRef.current = recorder;
      startLevelMonitor(stream);
      chunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (mediaRecorderRef.current !== recorder) return;
        if (event.data && event.data.size > 0) {
          chunksRef.current.push(event.data);
        }
      };
      recorder.onstop = () => {
        // A cancelled recorder can deliver queued events after a new capture
        // starts. It must neither upload nor discard the new capture's chunks.
        if (mediaRecorderRef.current !== recorder) return;
        handleRecordingStop();
      };
      recordingStartTimeRef.current = Date.now();
      recordingEndTimeRef.current = null;
      setRecordingDuration(0);
      recorder.start();
      setIsRecording(true);
      emitState('recording');
      logVoiceMemo('recording-started', {
        trackCount: typeof stream?.getTracks === 'function' ? stream.getTracks().length : null,
        inputMode: signalRef.current.inputMode
      });
      clearDurationTimer();
      durationIntervalRef.current = setInterval(() => {
        if (recordingStartTimeRef.current == null) return;
        const elapsed = Date.now() - recordingStartTimeRef.current;
        setRecordingDuration(elapsed);
        // Auto-stop at max duration (5 minutes)
        if (elapsed >= MAX_RECORDING_MS) {
          logVoiceMemo('recording-max-duration-reached', { elapsed, maxMs: MAX_RECORDING_MS });
          recordingEndTimeRef.current = recordingStartTimeRef.current + MAX_RECORDING_MS;
          try {
            mediaRecorderRef.current?.stop();
          } catch (_) { /* ignore */ }
          setIsRecording(false);
          emitState('processing');
          clearDurationTimer();
          cleanupStream();
          // resumeMediaIfNeeded(playerRef, wasPlayingBeforeRecordingRef);
          // Also resume music player
          // if (typeof onResumeMusic === 'function') {
          //   try { onResumeMusic(); } catch (_) { /* ignore */ }
          // }
          emitLevel(null);
        }
      }, 100);
    } catch (err) {
      if (acquisitionRef.current !== acquisition) return;
      // resumeMediaIfNeeded(playerRef, wasPlayingBeforeRecordingRef);
      // Also resume music player on error
      // if (typeof onResumeMusic === 'function') {
      //   try { onResumeMusic(); } catch (_) { /* ignore */ }
      // }
      cleanupStream();
      emitError(new Error('Failed to access microphone'), 'Failed to access microphone', 'mic_access_denied', false);
      logVoiceMemo('recording-start-error', { code: 'mic_access_denied' }, { level: 'warn' });
    }
  }, [cleanupStream, clearDurationTimer, emitError, emitLevel, emitState, handleRecordingStop, logVoiceMemo, onPauseMusic, playerRef, preferredMicrophoneId, startLevelMonitor]);

  const stopRecording = useCallback(() => {
    acquisitionRef.current = null;
    recordingEndTimeRef.current ??= Date.now();
    logVoiceMemo('recording-stop-request');
    try {
      mediaRecorderRef.current?.stop();
    } catch (_) {
      // ignore
    }
    setIsRecording(false);
    emitState('processing');
    clearDurationTimer();
    setRecordingDuration(0);
    cleanupStream();
    // resumeMediaIfNeeded(playerRef, wasPlayingBeforeRecordingRef);
    // Also resume music player
    // if (typeof onResumeMusic === 'function') {
    //   try { onResumeMusic(); } catch (_) { /* ignore */ }
    // }
    emitLevel(null);
  }, [cleanupStream, clearDurationTimer, emitLevel, emitState, logVoiceMemo]);

  const cancelUpload = useCallback(() => {
    // Set cancelled flag to prevent handleRecordingStop from processing
    cancelledRef.current = true;
    acquisitionRef.current = null;
    lastAudioPayloadRef.current = null;
    savedArtifactRef.current = null;
    setSavedArtifact(null);

    // Abort any in-flight API request
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }

    clearDurationTimer();
    cleanupStream();
    setIsRecording(false);
    // Discard any pending chunks
    const chunksDiscarded = chunksRef.current.length;
    chunksRef.current = [];

    // Reset state
    setUploading(false);
    emitState('idle');

    logVoiceMemo('recording-cancelled', {
      reason: 'user_cancel',
      chunksDiscarded,
      wasUploading: uploading
    });
  }, [cleanupStream, clearDurationTimer, emitState, logVoiceMemo, uploading]);

  const retryTranscription = useCallback(async () => {
    const payload = lastAudioPayloadRef.current;
    if (!payload) throw new Error('No audio available for retry');

    retryAbortRef.current = new AbortController();
    let timeoutId;

    try {
      setUploading(true);
      emitState('processing');

      const resp = await Promise.race([
        DaysideAPI('api/v1/fitness/voice_memo', payload, 'POST'),
        new Promise((_, reject) => {
          timeoutId = setTimeout(() => reject(new Error('Processing timed out')), UPLOAD_TIMEOUT_MS);
        })
      ]);

      if (retryAbortRef.current?.signal.aborted) {
        logVoiceMemo('retry-transcription-aborted', { reason: 'user_cancel' });
        return null;
      }

      if (!resp?.ok) {
        throw new Error(resp?.error || 'Transcription failed');
      }

      const memo = resp.memo || null;
      if (memo) {
        lastAudioPayloadRef.current = null;
        logVoiceMemo('retry-transcription-complete', { memoId: memo.memoId || null });
      }
      emitState('ready');
      return memo;
    } catch (err) {
      if (retryAbortRef.current?.signal.aborted) {
        logVoiceMemo('retry-transcription-aborted', { reason: 'user_cancel', phase: 'error' });
        return null;
      }
      const artifact = parseApiErrorBody(err)?.artifact || null;
      if (artifact) {
        savedArtifactRef.current = artifact;
        setSavedArtifact(artifact);
      }
      const failure = uploadFailureCopy(err);
      logVoiceMemo('retry-transcription-error', failureFields(err, failure.code, artifact), { level: 'warn' });
      throw artifact ? Object.assign(new Error(artifactMessage(artifact)), { artifact }) : new Error(failure.message);
    } finally {
      clearTimeout(timeoutId);
      setUploading(false);
      retryAbortRef.current = null;
    }
  }, [emitState, logVoiceMemo]);

  const hasAudioBlob = Boolean(lastAudioPayloadRef.current);

  useEffect(() => () => {
    clearDurationTimer();
    cleanupStream();

    // Abort any in-flight upload on unmount
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    if (retryAbortRef.current) {
      retryAbortRef.current.abort();
      retryAbortRef.current = null;
    }
    lastAudioPayloadRef.current = null;
    // Unmount is a cancel: force any still-pending MediaRecorder.onstop handler
    // to discard its chunks instead of uploading. Resetting to false here caused
    // a race where onstop fired after cleanup and proceeded to upload the audio.
    cancelledRef.current = true;
    acquisitionRef.current = null;

    try {
      mediaRecorderRef.current?.stop();
    } catch (_) {
      // ignore
    }
    mediaRecorderRef.current = null;
  }, [cleanupStream, clearDurationTimer]);

  return {
    isRecording,
    recordingDuration,
    uploading,
    error,
    setError,
    startRecording,
    stopRecording,
    cancelUpload,
    retryTranscription,
    hasAudioBlob,
    // The durable capture behind a failed transcription, when there is one.
    // Its presence is what lets the overlay promise the recording is safe.
    savedArtifact
  };
};

export default useVoiceMemoRecorder;
