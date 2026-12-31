import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import getLogger from '../../../../frontend/src/lib/logging/Logger.js';
import { useDirectMedia } from './useDirectMedia.js';

const storedCall = 'calling.caller.callId';
export function savedCallId() {
  try { return sessionStorage.getItem(storedCall); } catch { return null; }
}
export function forgetCall(callId) {
  if (savedCallId() === callId) sessionStorage.removeItem(storedCall);
}

const id = prefix => prefix + '-' + crypto.randomUUID();
const stop = stream => stream?.getTracks().forEach(track => track.stop());

/**
 * The caller's end of a call to a place in the house: the lease, the ringing, this computer's microphone and camera,
 * and letting all of it go again. What the two ends do on the line belongs to whoever uses this.
 *
 * It calls once when it is mounted with a `place`, and `onDone(reason)` says that the call is over: the reason the
 * station gave, or `left`, `closed`, `lost`, `unreachable` or `failed`, or `{ error }` with the station's own words.
 *
 * @param {object} caller
 * @param {{id: string}} caller.place
 * @param {{start: Function, ring: Function, end: Function, leaving: Function, resumed?: object}} caller.calls answer null when access has ended
 * @param {Array} caller.channels what this end offers (see useCallLine)
 * @param {boolean} [caller.camera] open the camera as the call is placed
 * @param {(opened: MediaStream) => Promise<MediaStream>} [caller.shapeMicrophone] what to send in place of the microphone as it
 *   was opened. This hook goes on owning the opened one; whoever shapes it lets go of what it added
 * @param {number} [caller.connectWithinMs] how long the two pages have to find each other once the place answered
 */
export function useCaller({ place, calls, channels, camera: cameraFirst = false, connectWithinMs = 25_000, shapeMicrophone, onMessage, onDone, onDenied }) {
  const logger = useMemo(() => getLogger().child({ component: 'useCaller', deviceId: place.id }), [place.id]);
  const [session, setSession] = useState(null);
  const [answered, setAnswered] = useState(false);
  const [microphone, setMicrophone] = useState(null);
  const [camera, setCamera] = useState(null);
  const resumed = Boolean(calls.resumed);
  const [muted, setMuted] = useState(resumed);
  const [openingMicrophone, setOpeningMicrophone] = useState(false);
  const [problem, setProblem] = useState('');
  const run = useRef(null); // what this call holds, so that it can always be let go
  const lineRef = useRef(null);
  const latest = useRef({}); latest.current = { calls, onDone, onDenied, cameraFirst, shapeMicrophone };

  const finish = useCallback(reason => {
    const current = run.current;
    if (!current) return;
    run.current = null;
    logger.info('call-session.ended', { callId: current.callId ?? null, reason: reason?.error ? 'refused' : reason });
    if (current.callId) {
      forgetCall(current.callId);
      if (reason !== 'closed') lineRef.current?.hangUp('instructor_left');
      latest.current.calls.end({ callId: current.callId }).catch(error => logger.warn('call-session.end-failed', { reason: error.message }));
    }
    stop(current.microphone); stop(current.camera);
    setMicrophone(null); setCamera(null); setSession(null);
    latest.current.onDone(reason);
  }, [logger]);

  const line = useDirectMedia({ end: 'caller', session, audio: muted ? null : microphone?.getAudioTracks()[0] ?? null,
    video: camera?.getVideoTracks()[0] ?? null, channels, onMessage, onEnd: finish });
  lineRef.current = line;

  const openMicrophone = useCallback(async current => {
    setOpeningMicrophone(true);
    try {
      const opened = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (run.current !== current) { stop(opened); return; }
      current.microphone = opened;
      const sent = await latest.current.shapeMicrophone?.(opened) ?? opened;
      if (run.current !== current) return;
      setMicrophone(sent);
      setMuted(false);
      setProblem('');
    } catch (error) {
      stop(current.microphone);
      logger.warn('call-session.microphone-failed', { reason: error.name });
      if (run.current !== current) return;
      setMuted(true);
      setProblem('Your microphone did not open, so they cannot hear you. Allow it in the browser and try again.');
    } finally {
      if (run.current === current) setOpeningMicrophone(false);
    }
  }, [logger]);
  const switchMicrophone = useCallback(() => {
    if (microphone) setMuted(now => !now);
    else if (run.current && !openingMicrophone) return openMicrophone(run.current);
  }, [microphone, openMicrophone, openingMicrophone]);

  const openCamera = useCallback(async () => {
    const current = run.current;
    try {
      const opened = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 } } });
      if (!current || run.current !== current) { stop(opened); return; }
      current.camera = opened;
      setCamera(opened); setProblem('');
    } catch (error) {
      logger.warn('call-session.camera-failed', { reason: error.name });
      if (run.current === current) setProblem('Your camera did not open. Allow it in the browser and try again.');
    }
  }, [logger]);
  const switchCamera = useCallback(() => {
    if (!camera) return openCamera();
    stop(camera);
    if (run.current) run.current.camera = null;
    setCamera(null);
    return undefined;
  }, [camera, openCamera]);

  useEffect(() => {
    async function call() {
      const { resumed } = latest.current.calls;
      const current = run.current = {};
      if (resumed) {
        current.callId = resumed.callId;
        current.credential = resumed.credential;
        setSession(resumed);
        setAnswered(true);
        // A returning page has no consent to reopen either input.
        return;
      }
      const mineStill = () => run.current === current;
      await openMicrophone(current);
      if (!mineStill()) return;
      if (latest.current.cameraFirst) void openCamera();
      try {
        const lease = await latest.current.calls.start({ deviceId: place.id, attemptId: id('attempt'), peerId: id('phone') });
        if (lease?.callId) current.callId = lease.callId;
        if (!mineStill()) { if (lease?.callId) await latest.current.calls.end({ callId: lease.callId }); return; }
        if (!lease) { finish('left'); latest.current.onDenied(); return; }
        if (lease.error) { finish({ error: lease.error }); return; }
        current.credential = lease.credential;
        try { sessionStorage.setItem(storedCall, lease.callId); } catch { /* Calling still works without storage. */ }
        logger.info('call-session.calling', { callId: lease.callId });
        setSession({ ...lease, peerRevision: 0 });
        const result = await latest.current.calls.ring({ callId: lease.callId });
        if (!mineStill()) return;
        if (!result) { finish('left'); latest.current.onDenied(); return; }
        if (!result.answered) { finish(result.reason ?? 'failed'); return; }
        setAnswered(true);
      } catch (error) {
        logger.warn('call-session.failed', { reason: error.message });
        if (mineStill()) finish('failed');
      }
    }
    // A moment later, so that a component mounted twice at once places one call.
    const timer = setTimeout(call, 0);
    const leave = () => {
      clearTimeout(timer);
      const current = run.current;
      if (!current) return;
      run.current = null;
      setSession(null);
      setAnswered(false);
      stop(current.microphone); stop(current.camera);
      if (current.callId) latest.current.calls.leaving({ callId: current.callId, credential: current.credential })
        .catch(error => logger.warn('call-session.leaving-failed', { reason: error.message }));
    };
    window.addEventListener('pagehide', leave);
    return () => { clearTimeout(timer); window.removeEventListener('pagehide', leave); finish('left'); };
  }, [finish, logger, openCamera, openMicrophone, place.id]);

  const waiting = answered && !line.live && !line.reconnecting;
  useEffect(() => {
    if (!waiting) return undefined;
    const timer = setTimeout(() => finish('unreachable'), connectWithinMs);
    return () => clearTimeout(timer);
  }, [connectWithinMs, finish, waiting]);

  const canSwitchMicrophone = Boolean(microphone || (session && !openingMicrophone));
  return { ...line, session, callId: session?.callId ?? null, answered, resumed, microphone, muted,
    canSwitchMicrophone, switchMicrophone, camera, switchCamera, problem, finish };
}
