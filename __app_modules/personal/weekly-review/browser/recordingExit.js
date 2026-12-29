import { useLayoutEffect, useMemo, useRef } from 'react';
import { usePresentation, useDismissGuard } from '../../../../__capabilities/screen-host/browser/runtime.mjs';
import { withTimeout } from './hooks/withTimeout.js';

export function recordingGuard({ stop, flush, finalize, removeDraft, signal, onFailure }) {
  let pending;
  async function save() {
    let expired = false;
    const active = () => !expired && !signal?.aborted;
    async function upload() {
      if (!active()) return;
      await stop();
      if (!active()) return;
      await flush();
      if (active()) return finalize();
    }

    try {
      // Keep deletion outside the race. A late success has no authority to
      // delete a draft after timeout or forced removal.
      const response = await withTimeout(upload(), 8000);
      expired = true;
      if (response?.ok === true && !signal?.aborted) {
        await removeDraft();
        return { allow: true, persisted: true };
      }
      if (!signal?.aborted) onFailure?.('unconfirmed');
    } catch (error) {
      onFailure?.(error?.message);
    }
    return { allow: true, persisted: false };
  }
  return () => pending ??= save();
}

export function useRecordingExit(recording) {
  const { lifecycle } = usePresentation();
  const placementGuard = useDismissGuard();
  const guardExit = lifecycle.guard ?? placementGuard;
  const latest = useRef(recording);
  useLayoutEffect(() => { latest.current = recording; });

  // Keep one registration while recording duration, upload state and the
  // progress modal change. Snapshot the session when close starts.
  const check = useMemo(() => {
    let guard;
    return () => {
      guard ??= recordingGuard({ ...latest.current, signal: lifecycle.signal });
      return guard();
    };
  }, [lifecycle.signal]);
  useLayoutEffect(() => guardExit?.(check), [guardExit, check]);

  return useMemo(() => {
    if (!lifecycle.close) return undefined;
    if (guardExit) return () => lifecycle.close();
    // A dismissible placement exposes only close, so save before dismissal.
    let pending;
    return () => pending ??= check().then(() =>
      lifecycle.signal.aborted ? 'stale' : lifecycle.close());
  }, [guardExit, lifecycle, check]);
}
