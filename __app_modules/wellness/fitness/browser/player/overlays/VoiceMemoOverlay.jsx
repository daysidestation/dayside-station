import React, { useMemo, useState, useEffect, useCallback, useLayoutEffect } from 'react';
import ReactDOM from 'react-dom';
import PropTypes from 'prop-types';
import useVoiceMemoRecorder from "../panels/hooks/useVoiceMemoRecorder.js";
import { MicLevelIndicator } from "../../shared/index.js";
import { formatTime } from "../../shared/utils/time.js";
import "./VoiceMemoOverlay.scss";
import { playbackLog } from "../../../../../../__capabilities/playback/browser/contracts.mjs";
import { getDaysideLogger } from '@/lib/logging/singleton.js';
import { useFitnessContext } from "../../context/FitnessContext.jsx";
import { resolveDismissAction } from "./voiceMemoOverlayUtils.js";
import { resolveCurrentMemo } from "./resolveCurrentMemo.js";

// Auto-accept countdown for review mode
const VOICE_MEMO_AUTO_ACCEPT_MS = 8000;
const REVIEW_TIMEOUT_MS = 8000;
// Review transcripts longer than this switch to the left-aligned scrolling layout.
const LONG_TRANSCRIPT_CHARS = 200;

const Icons = {
  Review: () => (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <polygon points="5 3 19 12 5 21 5 3"></polygon>
    </svg>
  ),
  Redo: () => (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21.5 2v6h-6M2.5 22v-6h6M2 11.5a10 10 0 0 1 18.8-4.3M22 12.5a10 10 0 0 1-18.8 4.3"/>
    </svg>
  ),
  Delete: () => (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="3 6 5 6 21 6"></polyline>
      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
    </svg>
  ),
  Keep: () => (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="20 6 9 17 4 12"></polyline>
    </svg>
  ),
  Close: () => (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <line x1="18" y1="6" x2="6" y2="18"></line>
      <line x1="6" y1="6" x2="18" y2="18"></line>
    </svg>
  ),
  Record: () => (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"></path>
      <path d="M19 10v2a7 7 0 0 1-14 0v-2"></path>
      <line x1="12" y1="19" x2="12" y2="22"></line>
      <line x1="8" y1="22" x2="16" y2="22"></line>
    </svg>
  ),
  Stop: () => (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="6" y="6" width="12" height="12" rx="2" ry="2"></rect>
    </svg>
  ),
  Processing: () => (
    <svg className="voice-memo-overlay__processing-spinner" width="48" height="48" viewBox="0 0 48 48" fill="none">
      {/* Animated sound wave bars */}
      <rect className="voice-memo-overlay__wave-bar voice-memo-overlay__wave-bar--1" x="8" y="16" width="4" height="16" rx="2" fill="currentColor" />
      <rect className="voice-memo-overlay__wave-bar voice-memo-overlay__wave-bar--2" x="16" y="12" width="4" height="24" rx="2" fill="currentColor" />
      <rect className="voice-memo-overlay__wave-bar voice-memo-overlay__wave-bar--3" x="24" y="8" width="4" height="32" rx="2" fill="currentColor" />
      <rect className="voice-memo-overlay__wave-bar voice-memo-overlay__wave-bar--4" x="32" y="12" width="4" height="24" rx="2" fill="currentColor" />
      <rect className="voice-memo-overlay__wave-bar voice-memo-overlay__wave-bar--5" x="40" y="16" width="4" height="16" rx="2" fill="currentColor" />
    </svg>
  )
};

// Legacy formatTime wrapper for backward compatibility
const formatTimeLocal = (seconds) => {
  if (!seconds || isNaN(seconds)) return '00:00';
  return formatTime(seconds, { format: 'auto' });
};

const formatMemoTimestamp = (memo) => {
  if (!memo) return '';
  if (memo.sessionElapsedSeconds != null) {
    return formatTimeLocal(Math.max(0, Math.round(memo.sessionElapsedSeconds)));
  }
  if (memo.createdAt) {
    try {
      const dt = new Date(memo.createdAt);
      return dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } catch (_) {
      return '';
    }
  }
  return '';
};

const durableRef = memo => memo?.artifactRef ||
  (/^vm_[A-Za-z0-9]{16}$/.test(memo?.memoId) ? memo.memoId : null);

const VoiceMemoOverlay = ({
  overlayState = null,
  voiceMemos = [],
  onClose = null,
  onOpenReview = null,
  onOpenList = null,
  onOpenRedo = null,
  onRemoveMemo = null,
  onAddMemo = null,
  onReplaceMemo = null,
  sessionId = null,
  preferredMicrophoneId = ''
}) => {
  const fitnessCtx = useFitnessContext();

  // If the overlay was opened for a historical session (retroactive memo from
  // FitnessSessionDetailWidget), overlayState.sessionId overrides the default
  // active-session id passed in as a prop.
  const effectiveSessionId = overlayState?.sessionId || sessionId;

  const logVoiceMemo = useCallback((event, payload = {}, options = {}) => {
    playbackLog('voice-memo', {
      event,
      ...payload
    }, {
      level: options.level || 'info',
      context: {
        source: 'VoiceMemoOverlay',
        sessionId: effectiveSessionId || null,
        ...(options.context || {})
      },
      tags: options.tags || undefined
    });
  }, [effectiveSessionId]);

  // One event per review-panel action (keep | redo | delete | close |
  // auto-accept). On 2026-12-02 the panel's buttons left no trace of which one
  // was pressed; this makes the next incident readable from the log store.
  const logReviewAction = useCallback((action) => {
    const startedAt = overlayState?.startedAt;
    logVoiceMemo('review-action', {
      action,
      memoId: overlayState?.memoId || null,
      autoAccept: Boolean(overlayState?.autoAccept),
      msSinceOpen: Number.isFinite(startedAt) ? Date.now() - startedAt : null
    });
  }, [logVoiceMemo, overlayState?.memoId, overlayState?.autoAccept, overlayState?.startedAt]);

  const sortedMemos = useMemo(() => {
    return voiceMemos.slice().sort((a, b) => {
      const aValue = a?.createdAt ?? (a?.sessionElapsedSeconds != null ? a.sessionElapsedSeconds * 1000 : 0);
      const bValue = b?.createdAt ?? (b?.sessionElapsedSeconds != null ? b.sessionElapsedSeconds * 1000 : 0);
      return Number(bValue) - Number(aValue);
    });
  }, [voiceMemos]);

  // Prefer the live memo from the session list (SSoT) so a redo that replaces a
  // memo in place is reflected immediately, falling back to the inline snapshot
  // only for retroactive memos that have no id in the list. See resolveCurrentMemo.
  // narrowed to memo/memoId — resolveCurrentMemo only reads those two fields
  const currentMemo = useMemo(
    () => resolveCurrentMemo(overlayState, voiceMemos),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [overlayState?.memo, overlayState?.memoId, voiceMemos]
  );

  const requiresReview = Boolean(currentMemo?.reviewReason);
  const autoAccept = overlayState?.autoAccept && !requiresReview;
  const [autoAcceptProgress, setAutoAcceptProgress] = useState(0);
  // Fix 6 (bugbash 4C.5): Track if user cancelled auto-accept via interaction
  const [autoAcceptCancelled, setAutoAcceptCancelled] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const micLevelRafRef = React.useRef(null);
  const closeButtonRef = React.useRef(null);
  const recordButtonRef = React.useRef(null);
  const autoStartRef = React.useRef(false);
  const overlayRef = React.useRef(null);
  const panelRef = React.useRef(null);
  // Stale state reset cooldown to prevent render loops (see audit 2026-01-19)
  const staleResetCooldownRef = React.useRef({ lastReset: 0, recentResets: [] });
  // Track if pointerdown occurred on overlay since opening (prevents instant close, see bug 2026-01-26)
  const hadPointerDownRef = React.useRef(false);

  const [retrying, setRetrying] = useState(false);
  const submitReview = fitnessCtx?.submitReview;
  // Each capture/review owns its callbacks. Invalidate them on session changes,
  // navigation, and unmount, including while the server is acknowledging a decision.
  const token = useMemo(() => ({}), [sessionId, effectiveSessionId, overlayState?.open,
    overlayState?.mode, overlayState?.memoId, overlayState?.startedAt]);
  const active = React.useRef(null);
  const pending = React.useRef(null);
  const [decision, setDecision] = useState(null);
  useLayoutEffect(() => {
    active.current = token;
    pending.current = null;
    setDecision(null);
    setRetrying(false);
    setAutoAcceptCancelled(false);
    return () => {
      active.current = null;
      pending.current?.cancel?.();
    };
  }, [token]);

  const decide = useCallback(async (action, memo, apply, replacement) => {
    if (active.current !== token || pending.current) return;
    const ref = durableRef(memo);
    const nextRef = durableRef(replacement);
    if (!submitReview || !effectiveSessionId || !ref ||
        (action === 'replace' && (!nextRef || nextRef === ref))) {
      apply();
      return;
    }
    const input = { sessionId: effectiveSessionId, action, ref, ...(nextRef ? { nextRef } : {}) };
    const attempt = async () => {
      if (active.current !== token || pending.current?.busy) return;
      const controller = new AbortController();
      let timeout;
      const deadline = new Promise((_, reject) => {
        timeout = setTimeout(() => {
          controller.abort();
          reject(Error('Review timed out'));
        }, REVIEW_TIMEOUT_MS);
      });
      pending.current = { busy: true, cancel: () => { clearTimeout(timeout); controller.abort(); } };
      setDecision(pending.current);
      setAutoAcceptCancelled(true);
      try {
        const response = await Promise.race([submitReview(input, { signal: controller.signal }), deadline]);
        const expected = action === 'delete' ? null : nextRef || ref;
        if (response?.ok !== true || response.activeRef !== expected) {
          throw Object.assign(Error('Unconfirmed review'), { status: response?.status });
        }
      } catch (error) {
        if (active.current !== token) return;
        const status = error?.status;
        const rejected = status >= 400 && status < 500 && ![408, 425, 429].includes(status);
        logVoiceMemo('review-unconfirmed', { action, ref, status }, { level: 'warn' });
        pending.current = rejected ? { rejected: true, action } : { retry: attempt };
        setDecision(pending.current);
        return;
      } finally {
        clearTimeout(timeout);
      }
      if (active.current !== token) return;
      pending.current = null;
      setDecision(null);
      apply(true);
    };
    return attempt();
  }, [effectiveSessionId, logVoiceMemo, submitReview, token]);

  const handleAccept = useCallback(() => {
    logVoiceMemo('overlay-accept', { memoId: overlayState?.memoId || null });
    return decide('keep', currentMemo, confirmed => {
      if (confirmed && (currentMemo?.reviewReason || currentMemo?.reviewPending) && effectiveSessionId === sessionId) {
        onReplaceMemo?.(currentMemo.memoId, { ...currentMemo, reviewPending: false, reviewReason: null, reviewUntil: null });
      }
      onClose?.();
    });
  }, [logVoiceMemo, onClose, overlayState?.memoId, decide, currentMemo, effectiveSessionId, sessionId, onReplaceMemo]);

  // Fix 6 (bugbash 4C.5): Cancel auto-accept countdown on any user interaction
  const handleUserInteraction = useCallback(() => {
    if (overlayState?.autoAccept && !autoAcceptCancelled) {
      setAutoAcceptCancelled(true);
      setAutoAcceptProgress(0);
      logVoiceMemo('auto-accept-cancelled');
    }
  }, [overlayState?.autoAccept, autoAcceptCancelled, logVoiceMemo]);

  const handleRedo = useCallback((memoId) => {
    if (!memoId) return;
    logVoiceMemo('overlay-redo-request', { memoId });
    onOpenRedo?.(memoId, { onComplete: overlayState?.onComplete, sessionId: overlayState?.sessionId });
  }, [logVoiceMemo, onOpenRedo, overlayState?.onComplete, overlayState?.sessionId]);

  const handleDelete = useCallback((memo = currentMemo) => {
    const memoId = memo?.memoId;
    if (!memoId) return;
    return decide('delete', memo, () => {
      onRemoveMemo?.(memoId);
      const remaining = voiceMemos.some(m => m && String(m.memoId) !== String(memoId));
      if (!remaining || overlayState?.onComplete) onClose?.();
      else if (overlayState?.mode !== 'list') onOpenList?.();
    });
  }, [decide, currentMemo, overlayState?.mode, overlayState?.onComplete, voiceMemos, onRemoveMemo, onClose, onOpenList]);

  const cancelTake = useCallback(() => {
    if (overlayState?.memoId && currentMemo) {
      onOpenReview?.(currentMemo, { autoAccept: false, fromRecording: true });
    } else {
      onClose?.();
    }
  }, [currentMemo, onClose, onOpenReview, overlayState?.memoId]);

  const handleRedoCaptured = useCallback((memo) => {
    // Guard: Don't process if overlay was already closed
    if (!overlayState?.open || active.current !== token || pending.current) {
      logVoiceMemo('overlay-redo-captured-orphaned', {
        memoId: memo?.memoId,
        reason: 'overlay_closed'
      });
      return;
    }

    if (!memo) {
      logVoiceMemo('overlay-redo-cancel');
      cancelTake();
      return;
    }

    const targetId = overlayState?.memoId;
    // Retroactive memo attached to a historical (non-active) session: skip
    // onAddMemo (which would pollute the active session's in-memory memo
    // list). The backend has already persisted the memo under the correct
    // sessionId; the onComplete callback will refresh the detail view.
    const isRetroactive = Boolean(overlayState?.sessionId)
      && overlayState.sessionId !== sessionId;

    // Check if transcript indicates no meaningful content - auto-redo.
    // NOT applicable to retroactive capture: that's a one-shot user action
    // and the GPT classifier can false-positive (e.g. "Additional Memo." →
    // "[No Memo]"), which would trap the user in a recording loop. Surface
    // the transcript in the review UI instead and let them Redo manually.
    const transcript = (memo.transcriptClean || memo.transcriptRaw || '').trim().toLowerCase();
    const isNoMemo = transcript === '[no memo]' || transcript === 'no memo' || transcript === 'no memo.' || transcript.includes('[no memo]');
    if (isNoMemo && !isRetroactive && !memo.reviewReason) {
      logVoiceMemo('overlay-redo-auto-retry', { reason: 'no-memo-transcript', memoId: memo.memoId || null });
      // Reset state so recording auto-starts again
      autoStartRef.current = false;
      setRecorderState('idle');
      // Stay in redo mode - recording will auto-start via useLayoutEffect
      return;
    }
    logVoiceMemo('overlay-redo-captured', {
      memoId: targetId || memo.memoId || null,
      retroactive: isRetroactive,
      historicalSessionId: isRetroactive ? String(overlayState.sessionId) : null
    });
    // A historical take belongs only to the inline review and the server.
    if (isRetroactive) {
      onOpenReview?.(memo, { autoAccept: false, fromRecording: true });
      return;
    }
    const showTake = () => {
      const stored = targetId ? onReplaceMemo?.(targetId, memo) : onAddMemo?.(memo);
      onOpenReview?.(stored || memo, { autoAccept: !memo.reviewReason, fromRecording: true });
    };
    if (targetId) return decide('replace', currentMemo, showTake, memo);
    showTake();
  }, [cancelTake, token, decide, currentMemo, logVoiceMemo, onAddMemo, onOpenReview, onReplaceMemo,
    overlayState?.memoId, overlayState?.open, overlayState?.sessionId, sessionId]);

  const [recorderState, setRecorderState] = useState('idle'); // idle|recording|processing|ready|error
  const [retryError, setRetryError] = useState(null);
  const {
    isRecording,
    recordingDuration,
    uploading,
    error: recorderError,
    setError: setRecorderError,
    startRecording,
    stopRecording,
    cancelUpload,
    retryTranscription,
    hasAudioBlob,
    savedArtifact
  } = useVoiceMemoRecorder({
    // FitnessPlayer and FitnessMusicPlayer own the overlay hold across
    // recording, review and redo. The recorder must not take a second pause.
    sessionId: effectiveSessionId,
    preferredMicrophoneId,
    onMemoCaptured: handleRedoCaptured,
    onStateChange: setRecorderState,
    onLevel: useCallback((level) => {
      if (micLevelRafRef.current) {
        cancelAnimationFrame(micLevelRafRef.current);
      }
      micLevelRafRef.current = requestAnimationFrame(() => {
        setMicLevel(Number.isFinite(level) ? level : 0);
      });
    }, [])
  });

  const isProcessing = uploading || recorderState === 'processing';
  const recorderErrorMessage = typeof recorderError === 'string' ? recorderError : recorderError?.message;
  const recorderErrorRetryable = recorderError?.retryable !== false;
  const isRecorderErrored = recorderState === 'error' || Boolean(recorderError);
  // The capture is stored before transcription is attempted, so a transcription
  // failure leaves a durable artifact. When one exists the panel must not read
  // as data loss, and closing it is a Close, not a Discard.
  const capturedArtifact = recorderError?.artifact || savedArtifact || null;
  const captureIsSafe = Boolean(capturedArtifact) && capturedArtifact.state !== 'permanently_failed';

  const handleRetryTranscription = useCallback(async () => {
    if (!retryTranscription || !hasAudioBlob) return;
    const memoId = currentMemo?.memoId || overlayState?.memoId;
    setRecorderError(null);
    setRetrying(true);
    setRetryError(null);
    setAutoAcceptCancelled(true);
    setAutoAcceptProgress(0);
    logVoiceMemo('retry-transcription-start', { memoId });
    try {
      const newMemo = await retryTranscription();
      if (active.current !== token) return;
      if (!newMemo) throw Error('Retry failed');
      await handleRedoCaptured(newMemo);
      logVoiceMemo('retry-transcription-success', { memoId, newMemoId: newMemo?.memoId });
    } catch (err) {
      if (active.current !== token) return;
      setRecorderState('error');
      setRetryError(err?.message || 'Retry failed');
      setRecorderError({ message: err?.message || 'Retry failed', retryable: true });
      logVoiceMemo('retry-transcription-failed', { memoId }, { level: 'warn' });
    } finally {
      if (active.current === token) setRetrying(false);
    }
  }, [token, retryTranscription, hasAudioBlob, currentMemo?.memoId, overlayState?.memoId, logVoiceMemo, handleRedoCaptured, setRecorderError]);

  const handleClose = useCallback(() => {
    if (pending.current?.rejected || pending.current?.retry) {
      onClose?.({ completed: false });
      return;
    }
    if (pending.current) return;
    const wasRecording = isRecording;
    const wasProcessing = isProcessing || recorderState === 'processing';

    if (overlayState?.mode === 'review') logReviewAction('close');
    logVoiceMemo('overlay-close-request', {
      mode: overlayState?.mode,
      memoId: overlayState?.memoId,
      wasRecording,
      wasProcessing,
      recorderState,
      reason: 'user_cancel'
    });

    // Cancel any in-flight or pending recording
    if (overlayState?.mode === 'redo' || wasRecording || wasProcessing) {
      cancelUpload?.();
    }

    // Stop recording if active - cancelledRef was set above, so
    // handleRecordingStop will discard chunks instead of processing
    if (wasRecording) {
      stopRecording();
    }

    // Force reset recorder state to idle
    setRecorderState('idle');

    if (overlayState?.mode === 'review') return onClose?.({ completed: false });
    if (overlayState?.mode === 'redo') return cancelTake();
    onClose?.();
  }, [cancelUpload, isProcessing, isRecording, logReviewAction, logVoiceMemo, onClose,
    cancelTake, overlayState?.mode, overlayState?.memoId, overlayState?.sessionId, recorderState, stopRecording]);

  const handleStartRedoRecording = useCallback(() => {
    setRecorderError(null);
    setRecorderState('recording');
    logVoiceMemo('overlay-redo-start-recording', { memoId: overlayState?.memoId || null });
    startRecording();
  }, [logVoiceMemo, overlayState?.memoId, setRecorderError, setRecorderState, startRecording]);

  useEffect(() => {
    // Fix 6 (bugbash 4C.5): Don't run countdown if cancelled by user
    if (!overlayState?.open || overlayState.mode !== 'review' || !autoAccept || autoAcceptCancelled) {
      setAutoAcceptProgress(0);
      return undefined;
    }
    const startedAt = overlayState.startedAt || Date.now();
    let cancelled = false;
    const update = () => {
      if (cancelled) return;
      const elapsed = Date.now() - startedAt;
      const progress = Math.max(0, Math.min(1, elapsed / VOICE_MEMO_AUTO_ACCEPT_MS));
      setAutoAcceptProgress(progress);
      if (progress >= 1 && !cancelled) {
        cancelled = true;
        logVoiceMemo('overlay-auto-accept', { memoId: overlayState?.memoId || null });
        logReviewAction('auto-accept');
        handleAccept();
      }
    };
    update();
    const interval = setInterval(update, 100);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
    // narrowed to open/mode/autoAccept/startedAt — memoId is only used in a log payload
    // when auto-accept completes, not to gate the timer
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overlayState?.open, overlayState?.mode, autoAccept, overlayState?.startedAt, handleAccept, autoAcceptCancelled, logVoiceMemo, logReviewAction]);

  useEffect(() => {
    if (!overlayState?.open) {
      setAutoAcceptProgress(0);
      setMicLevel(0);
      setAutoAcceptCancelled(false); // Fix 6: Reset cancelled flag when overlay closes
      setRetrying(false);
      setRetryError(null);
    }
  }, [overlayState?.open]);

  // Reset pointerdown tracking when overlay opens/closes (bug fix 2026-01-26)
  // This prevents instant close when overlay opens mid-click - the click's pointerdown
  // was on a different element (e.g., close button), not the overlay backdrop
  useEffect(() => {
    hadPointerDownRef.current = false;
  }, [overlayState?.open]);

  // DEBUG: Log xywh of overlay and panel
  useEffect(() => {
    if (!overlayState?.open) return;
    const logger = getDaysideLogger();
    const logDimensions = () => {
      const overlay = overlayRef.current;
      const panel = panelRef.current;
      if (overlay) {
        const rect = overlay.getBoundingClientRect();
        logger.info('voice-memo-overlay-dimensions', {
          element: 'overlay',
          mode: overlayState?.mode,
          x: rect.x.toFixed(1),
          y: rect.y.toFixed(1),
          width: rect.width.toFixed(1),
          height: rect.height.toFixed(1)
        });
      }
      if (panel) {
        const rect = panel.getBoundingClientRect();
        logger.info('voice-memo-panel-dimensions', {
          element: 'panel',
          mode: overlayState?.mode,
          x: rect.x.toFixed(1),
          y: rect.y.toFixed(1),
          width: rect.width.toFixed(1),
          height: rect.height.toFixed(1)
        });
      }
    };
    // Log after render settles
    const timeout = setTimeout(logDimensions, 100);
    return () => clearTimeout(timeout);
  }, [overlayState?.open, overlayState?.mode]);

  useEffect(() => {
    if (overlayState?.mode !== 'redo' && isRecording) {
      stopRecording();
    }
  }, [overlayState?.mode, isRecording, stopRecording]);

  useEffect(() => {
    if (overlayState?.mode !== 'redo') {
      setRecorderError(null);
    }
  }, [overlayState?.mode, setRecorderError]);

  // Auto-start recording for fresh redo captures (no memo id yet)
  useLayoutEffect(() => {
    if (!overlayState?.open || overlayState.mode !== 'redo') {
      autoStartRef.current = false;
      return;
    }

    if (decision || retrying || isRecorderErrored) return;

    // Detect and reset stale state (e.g., stuck in 'processing' from previous session)
    // `requesting` is the normal async getUserMedia window. Treating it as
    // stale resets autoStartRef and launches a second MediaRecorder (observed
    // twice on every capture in the 2026-08-29 session).
    if (recorderState !== 'idle' && recorderState !== 'requesting' && recorderState !== 'recording' && !isProcessing) {
      const now = Date.now();
      const cooldown = staleResetCooldownRef.current;
      const COOLDOWN_MS = 500;
      const WARNING_WINDOW_MS = 5000;
      const WARNING_THRESHOLD = 3;

      // Enforce cooldown to prevent render loop (see audit 2026-01-19)
      if (now - cooldown.lastReset < COOLDOWN_MS) {
        logVoiceMemo('overlay-open-stale-state-reset-blocked', {
          previousState: recorderState,
          mode: overlayState?.mode,
          timeSinceLastReset: now - cooldown.lastReset
        });
        return; // Skip reset - too soon
      }

      // Track reset frequency for monitoring
      cooldown.recentResets = cooldown.recentResets.filter(t => now - t < WARNING_WINDOW_MS);
      cooldown.recentResets.push(now);

      if (cooldown.recentResets.length >= WARNING_THRESHOLD) {
        logVoiceMemo('overlay-open-stale-state-reset-warning', {
          resetCount: cooldown.recentResets.length,
          windowMs: WARNING_WINDOW_MS,
          message: 'Frequent stale state resets detected - possible loop'
        });
      }

      cooldown.lastReset = now;

      logVoiceMemo('overlay-open-stale-state-reset', {
        previousState: recorderState,
        mode: overlayState?.mode
      });
      setRecorderState('idle');
      autoStartRef.current = false;
      return; // Let next render handle auto-start
    }

    // Auto-start recording in redo mode (whether new capture or redoing existing memo)
    if (!isRecording && !isProcessing && !isRecorderErrored && !autoStartRef.current) {
      autoStartRef.current = true;
      handleStartRedoRecording();
    }
  }, [overlayState?.open, overlayState?.mode, isRecording, isProcessing, isRecorderErrored, handleStartRedoRecording, logVoiceMemo, recorderState, decision, retrying]);

  useEffect(() => {
    if (!overlayState?.open) return;
    // Keep the overlay mounted; list should only open explicitly.
  }, [overlayState?.open]);

  useEffect(() => {
    if (overlayState?.mode !== 'redo' && recorderState !== 'idle' && recorderState !== 'ready') {
      setRecorderState('idle');
    }
  }, [overlayState?.mode, isProcessing, recorderState]);

  useEffect(() => () => {
    if (micLevelRafRef.current) {
      cancelAnimationFrame(micLevelRafRef.current);
    }
  }, []);

  // Focus management on mode change
  useEffect(() => {
    if (!overlayState?.open) return;
    if (overlayState.mode === 'redo') {
      // Focus record button when not recording, close button when recording (since stop button removed)
      const target = isRecording ? closeButtonRef.current : recordButtonRef.current;
      target?.focus?.();
    } else if (overlayState.mode === 'review' || overlayState.mode === 'list') {
      closeButtonRef.current?.focus?.();
    }
  }, [overlayState?.open, overlayState?.mode, isRecording]);

  // Stop all events from propagating to player underneath
  const stopEventPropagation = useCallback((_e) => {
   // e.stopPropagation();
 //   e.nativeEvent?.stopImmediatePropagation?.();
  }, []);

  // Handle pointerdown on overlay - enables backdrop click dismissal
  const handleOverlayPointerDown = useCallback((e) => {
    if (!hadPointerDownRef.current) {
      logVoiceMemo('overlay-pointerdown-received', {
        target: e.target?.className || 'unknown'
      });
    }
    hadPointerDownRef.current = true;
    stopEventPropagation(e);
  }, [logVoiceMemo, stopEventPropagation]);

  // Handle backdrop click (click outside panel to close)
  const handleBackdropClick = useCallback((e) => {
    // Bug fix 2026-01-26: Ignore clicks if no pointerdown occurred on the overlay
    // This prevents instant close when overlay opens mid-click (e.g., triggered by
    // pointerdown on close button, overlay opens, pointerup/click lands on backdrop)
    if (!hadPointerDownRef.current) {
      logVoiceMemo('backdrop-click-ignored', {
        reason: 'no_pointerdown_on_overlay',
        clickTarget: e.target?.className || 'unknown'
      });
      return;
    }
    // Only close if clicking directly on backdrop, not on panel or its children
    if (e.target === overlayRef.current) {
      if (pending.current) return handleClose();
      const action = resolveDismissAction('backdrop', recorderState);
      if (action === 'stop_and_transcribe') {
        logVoiceMemo('backdrop-stop-and-transcribe', { recorderState });
        stopRecording();
      } else {
        handleClose();
      }
    }
  }, [handleClose, logVoiceMemo, recorderState, stopRecording]);

  // Keyboard shortcuts
  useEffect(() => {
    if (!overlayState?.open) return;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (pending.current) return handleClose();
        const action = resolveDismissAction('escape', recorderState);
        if (action === 'stop_and_transcribe') {
          logVoiceMemo('escape-stop-and-transcribe', { recorderState });
          stopRecording();
        } else {
          handleClose();
        }
      }
      if (overlayState.mode === 'redo' && isRecording
          && (e.key === ' ' || e.key === 'Spacebar' || e.key === 'Enter')) {
        // Enter is the desktop equivalent of tapping Stop on a touch device.
        // Without this, a default-button "submit" from Chrome can click the
        // focused Cancel control and discard the recording unsaved.
        e.preventDefault();
        stopRecording();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [overlayState?.open, overlayState?.mode, isRecording, handleClose, stopRecording, recorderState, logVoiceMemo]);

  if (!overlayState?.open) {
    return null;
  }

  // BUG-06 Fix: Use portal to render at document.body for global accessibility
  // This allows voice memo to work from FitnessShow and other contexts,
  // not just when FitnessPlayer is mounted
  const portalTarget = typeof document !== 'undefined' ? document.body : null;

  const mode = overlayState.mode || 'list';
  const showList = mode === 'list';
  const showReview = mode === 'review';
  const showRedo = mode === 'redo';
  const titleText = showList
    ? 'Voice Memos'
    : showRedo
      ? (overlayState.memoId ? 'Record Voice Memo' : 'Voice Memo')
      : 'Voice Memo Review';

  const transcript = currentMemo?.transcriptClean || currentMemo?.transcriptRaw || currentMemo?.transcript || 'Transcription in progress…';
  const recordingTimeLabel = formatTimeLocal(Math.max(0, Math.floor(recordingDuration / 1000)));
  const displayTranscript = showRedo
    ? (isRecording || (!isProcessing && !isRecording) ? 'Recording…' : 'Processing voice memo…')
    : (showReview && !currentMemo ? 'Finalizing memo…' : transcript);
  // A long memo reads top-down and scrolls; a short one stays centred.
  const isLongTranscript = typeof displayTranscript === 'string' && displayTranscript.length > LONG_TRANSCRIPT_CHARS;
  // Redo/Delete act on the LIVE session's memo list. A retroactive memo was
  // saved straight to a historical session, so those controls stay off for it
  // even now that the backend mints it an id.
  const isRetroactiveReview = Boolean(overlayState?.sessionId) && overlayState.sessionId !== sessionId;
  const hasMemoId = Boolean(currentMemo?.memoId || overlayState?.memoId) && !isRetroactiveReview;
    
  const overlayContent = (
    <div
      ref={overlayRef}
      className={`voice-memo-overlay voice-memo-overlay--${mode}`}
      onClick={handleBackdropClick}
      onClickCapture={stopEventPropagation}
      onMouseDown={stopEventPropagation}
      onMouseDownCapture={stopEventPropagation}
      onMouseUp={stopEventPropagation}
      onMouseMove={handleUserInteraction}
      onTouchStart={(e) => { stopEventPropagation(e); handleUserInteraction(e); }}
      onTouchStartCapture={stopEventPropagation}
      onTouchEnd={stopEventPropagation}
      onPointerDown={handleOverlayPointerDown}
      onPointerDownCapture={stopEventPropagation}
      onPointerUp={stopEventPropagation}
      onDoubleClick={stopEventPropagation}
      onKeyDown={handleUserInteraction}
    >
      <div ref={panelRef} className={`voice-memo-overlay__panel${showReview ? ' voice-memo-overlay__panel--review' : ''}`}>
        <div className="voice-memo-overlay__header">
          <div className="voice-memo-overlay__title">{titleText}</div>
          <button type="button" className="voice-memo-overlay__close" disabled={Boolean(decision?.busy)} onClick={handleClose} aria-label="Close voice memo overlay" ref={closeButtonRef}>
            <Icons.Close />
          </button>
        </div>

        {decision ? (
          <div role="status" className="voice-memo-overlay__content">
            {decision.busy ? 'Saving decision…' : decision.rejected ? (
              <>
                The server rejected this decision. Close to leave without confirming.
                {decision.action === 'replace' && (
                  <button type="button" className="voice-memo-overlay__btn" onClick={cancelTake}>Return to original</button>
                )}
              </>
            ) : (
              <>
                Server confirmation unavailable. Close to leave without confirming.
                <button type="button" className="voice-memo-overlay__btn" onClick={decision.retry}>Retry decision</button>
              </>
            )}
          </div>
        ) : null}

        {!decision && showList ? (
          <div className="voice-memo-overlay__content">
            {sortedMemos.length === 0 ? (
              <div className="voice-memo-overlay__empty">No memos yet.</div>
            ) : (
              <ul className="voice-memo-overlay__list">
                {sortedMemos.map((memo) => {
                  const memoId = memo?.memoId;
                  if (!memoId) return null;
                  const timeLabel = formatMemoTimestamp(memo);
                  const memoTranscript = memo.transcriptClean || memo.transcriptRaw || memo.transcript || 'Transcription in progress…';
                  return (
                    <li className="voice-memo-overlay__list-item" key={memoId}>
                      <div className="voice-memo-overlay__list-body">
                        <div className="voice-memo-overlay__meta">{timeLabel || 'Recorded memo'}</div>
                        {(memo.reviewReason || memo.reviewPending) && <span>Check the transcript</span>}
                        {(!submitReview || !effectiveSessionId || !durableRef(memo)) && (
                          <span>Local review only. Server confirmation unavailable.</span>
                        )}
                        <div className="voice-memo-overlay__transcript">{memoTranscript}</div>
                      </div>
                      <div className="voice-memo-overlay__list-actions">
                        <button type="button" className="voice-memo-overlay__icon-btn voice-memo-overlay__icon-btn--redo" onClick={() => handleRedo(memoId)} title="Redo">
                          <Icons.Redo />
                        </button>
                        <button type="button" className="voice-memo-overlay__icon-btn voice-memo-overlay__icon-btn--delete" onClick={() => handleDelete(memo)} title="Delete">
                          <Icons.Delete />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        ) : null}

        {!decision && showReview ? (
          <div className="voice-memo-overlay__content voice-memo-overlay__content--review">
            {retrying ? (
              <div className="voice-memo-overlay__processing">
                <Icons.Processing />
                <span className="voice-memo-overlay__processing-text">Transcribing…</span>
              </div>
            ) : (
              <>
                {(!submitReview || !effectiveSessionId || !durableRef(currentMemo)) && (
                  <div role="status">Local review only. Server confirmation unavailable.</div>
                )}
                {requiresReview && (
                  <div role="alert" className="voice-memo-overlay__error">
                    Check the transcript. The microphone may not have picked up your voice.
                  </div>
                )}
                {retryError && <div className="voice-memo-overlay__error">{retryError}</div>}
                <div
                  data-harness-scroll=""
                  className={`voice-memo-overlay__transcript voice-memo-overlay__transcript--large${isLongTranscript ? ' voice-memo-overlay__transcript--long' : ''}`}
                >
                  {displayTranscript}
                </div>
              </>
            )}
            <div className="voice-memo-overlay__actions">
              <button
                type="button"
                className={`voice-memo-overlay__icon-btn voice-memo-overlay__icon-btn--keep ${autoAccept ? 'voice-memo-overlay__icon-btn--auto-accept' : ''}`}
                onClick={() => { logReviewAction('keep'); handleAccept(); }}
                title={autoAccept ? `Auto-saving in ${Math.ceil((1 - autoAcceptProgress) * VOICE_MEMO_AUTO_ACCEPT_MS / 1000)}s` : 'Keep'}
                disabled={retrying}
              >
                <Icons.Keep />
                {autoAccept && (
                  <div
                    className="voice-memo-overlay__auto-accept-bar"
                    style={{ transform: `scaleX(${autoAcceptProgress})` }}
                  />
                )}
              </button>
              {/* No "Retry Transcription" here. A memo in review already has its
                  transcript, and that button re-sent the same recording as a new
                  memo: on 2026-12-02 it sat beside Redo with a near-identical
                  arrow, was pressed twice for "record again", and one recording
                  became three memos. Retry lives in redo mode's error row, where
                  transcription actually failed. */}
              <button
                type="button"
                className="voice-memo-overlay__icon-btn voice-memo-overlay__icon-btn--redo"
                onClick={() => { logReviewAction('redo'); handleRedo(currentMemo?.memoId || overlayState?.memoId); }}
                title="Redo"
                disabled={retrying || !hasMemoId}
              >
                <Icons.Redo />
              </button>
              <button
                type="button"
                className="voice-memo-overlay__icon-btn voice-memo-overlay__icon-btn--delete"
                onClick={() => { logReviewAction('delete'); handleDelete(); }}
                title="Delete"
                disabled={retrying || !hasMemoId}
              >
                <Icons.Delete />
              </button>
            </div>
          </div>
        ) : null}

        {!decision && showRedo ? (
          <div className="voice-memo-overlay__content voice-memo-overlay__content--centered">
            {isProcessing ? (
              <div className="voice-memo-overlay__processing">
                <Icons.Processing />
                <span className="voice-memo-overlay__processing-text">Transcribing…</span>
              </div>
            ) : (
              <>
                <span className="voice-memo-overlay__prompt">
                  {overlayState?.fromFitnessVideoEnd ? 'How did it go?' : 'How is it going?'}
                </span>

                <MicLevelIndicator
                  level={(micLevel || 0) * 100}
                  bars={7}
                  orientation="horizontal"
                  size="lg"
                  variant="waveform"
                  activeColor="#ff6b6b"
                  className="voice-memo-overlay__mic-level"
                />

                {recorderErrorMessage ? <div className="voice-memo-overlay__error">{recorderErrorMessage}</div> : null}
                {capturedArtifact ? (
                  <div className="voice-memo-overlay__notice">
                    {captureIsSafe
                      ? 'Your recording is saved. It will be transcribed and added to this session automatically.'
                      : 'Your recording is saved, but transcription needs attention before it can be added.'}
                  </div>
                ) : null}

                <div className="voice-memo-overlay__redo-controls">
                  {!isRecording && !isRecorderErrored ? (
                    <button
                      type="button"
                      className="voice-memo-overlay__record-btn"
                      onClick={handleStartRedoRecording}
                      aria-label="Start recording"
                      ref={recordButtonRef}
                    >
                      <Icons.Record />
                    </button>
                  ) : null}

                  {isRecording ? (
                    <>
                      <div className="voice-memo-overlay__recording-status">
                        <div className="voice-memo-overlay__hint voice-memo-overlay__hint--recording">Recording…</div>
                        <div className="voice-memo-overlay__recording-time">{recordingTimeLabel}</div>
                      </div>
                      <button
                        type="button"
                        className="voice-memo-overlay__record-btn voice-memo-overlay__record-btn--active"
                        onClick={stopRecording}
                        aria-label="Stop recording"
                      >
                        <Icons.Stop />
                      </button>
                    </>
                  ) : null}

                  {isRecorderErrored ? (
                    <div className="voice-memo-overlay__retry-row">
                      {recorderErrorRetryable && hasAudioBlob ? (
                        <button type="button" className="voice-memo-overlay__btn" onClick={handleRetryTranscription}>Retry</button>
                      ) : recorderErrorRetryable ? (
                        <button type="button" className="voice-memo-overlay__btn" onClick={handleStartRedoRecording}>Re-record</button>
                      ) : null}
                      <button type="button" className="voice-memo-overlay__btn voice-memo-overlay__btn--ghost" onClick={handleClose}>
                        {capturedArtifact ? 'Close' : 'Discard'}
                      </button>
                    </div>
                  ) : null}
                </div>
              </>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );

  // BUG-06 Fix: Render via portal if available, otherwise render inline
  return portalTarget ? ReactDOM.createPortal(overlayContent, portalTarget) : overlayContent;
};

VoiceMemoOverlay.propTypes = {
  overlayState: PropTypes.shape({
    open: PropTypes.bool,
    mode: PropTypes.string,
    memoId: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
    autoAccept: PropTypes.bool,
    startedAt: PropTypes.number
  }),
  voiceMemos: PropTypes.arrayOf(PropTypes.shape({
    memoId: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
    transcriptClean: PropTypes.string,
    transcriptRaw: PropTypes.string,
    createdAt: PropTypes.number,
    sessionElapsedSeconds: PropTypes.number,
    videoTimeSeconds: PropTypes.number
  })),
  onClose: PropTypes.func,
  onOpenReview: PropTypes.func,
  onOpenList: PropTypes.func,
  onOpenRedo: PropTypes.func,
  onRemoveMemo: PropTypes.func,
  onAddMemo: PropTypes.func,
  onReplaceMemo: PropTypes.func,
  sessionId: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
  preferredMicrophoneId: PropTypes.string
};

export default VoiceMemoOverlay;
