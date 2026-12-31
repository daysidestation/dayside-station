import { useCallback, useLayoutEffect, useState } from 'react';

export const NOT_CAPTURING = Object.freeze({ voice: null, camera: null, problem: null });

/** Runs the hook that opens what this end sends. It is mounted only once someone answered, so nothing opens before that. */
export function Capture({ useCapture, onCapture, ...given }) {
  const { voice = null, camera = null, problem = null, element = null } = useCapture(given);
  useLayoutEffect(() => { onCapture({ voice, camera, problem }); }, [camera, onCapture, problem, voice]);
  useLayoutEffect(() => () => onCapture(NOT_CAPTURING), [onCapture]);
  return element;
}

const MUTED = 'visit.muted';
function wasMuted(callId) { try { return sessionStorage.getItem(MUTED) === callId; } catch { return false; } }

/** Muting is this call's, and a reload keeps it. */
export function useMicOn(callId) {
  const [muted, setMuted] = useState(null); // null until someone here chooses
  const setMicOn = useCallback(on => {
    setMuted(!on);
    try { if (on) sessionStorage.removeItem(MUTED); else sessionStorage.setItem(MUTED, callId); } catch { /* storage unavailable */ }
  }, [callId]);
  return [!(muted ?? (callId ? wasMuted(callId) : false)), setMicOn];
}
