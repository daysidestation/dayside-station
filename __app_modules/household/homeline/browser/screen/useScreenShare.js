/**
 * The computer's end of a shared screen. Chrome asks the person what to share;
 * the picture then goes straight to the chosen screen over the home network,
 * under a Home Line lease of kind `screen`.
 *
 * phase: idle → choosing → opening → live → idle, or failed with a `problem`. `ended`: idle again after a share.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DaysideAPI } from '../../../../../frontend/src/lib/api.mjs';
import getLogger from '../../../../../frontend/src/lib/logging/Logger.js';
import { useDisplayPicker, useShareOut } from '../../../../../__capabilities/calling/browser/public.mjs';
import { captureProblem } from './captureProblem.js';

/** A TV that was off takes a while to start. */
export const OPEN_TIMEOUT_MS = 75_000;
const problemOf = error => ({
  409: 'That screen is already in use. Stop what is being shared or the call on it, then try again.',
  401: 'Screen sharing works on the home network.',
  403: 'You are not allowed to share to that screen.',
}[error?.status] ?? 'The screen could not be opened. Check that it is on, then try again.');

const id = prefix => `${prefix}-${crypto.randomUUID()}`;

export function useScreenShare() {
  const pickDisplay = useDisplayPicker();
  const logger = useMemo(() => getLogger().child({ component: 'ScreenShare' }), []);
  const [state, setState] = useState({ phase: 'idle', target: null, problem: null, sound: false });
  // Chrome's window closed with nothing picked: how often, and whether the computer itself refused.
  const [returned, setReturned] = useState({ returned: 0, blocked: false });
  const [stream, setStream] = useState(null);
  const [session, setSession] = useState(null);
  const run = useRef(null); // { stream, callId, ended }: what this share holds, so that it can always be let go
  const shareRef = useRef(null);

  const finish = useCallback((reason, problem = null) => {
    const current = run.current;
    if (!current || current.ended) return;
    current.ended = true;
    current.stream?.getTracks().forEach(track => { track.onended = null; track.stop(); });
    if (current.callId) {
      shareRef.current?.hangUp(reason);
      DaysideAPI(`api/v1/homeline/calls/${current.callId}/end`, { reason }, 'POST', { keepalive: true })
        .catch(error => logger.warn('screen-share.end-failed', { callId: current.callId, reason: error.message }));
    }
    logger.info('screen-share.ended', { callId: current.callId ?? null, reason });
    shareRef.current?.reset();
    setSession(null);
    setStream(null);
    setState(old => ({ ...old, phase: problem ? 'failed' : 'idle', problem, ended: true }));
  }, [logger]);

  const onEvent = useCallback(event => {
    if (event.type === 'hangup' && event.reason === 'other_screen') finish('other_screen', 'That TV was switched on or off, so the other screen in the room took over. Share again to use it.');
    else if (event.type === 'hangup') finish('closed_on_screen');
    else if (event.type === 'error') finish('signaling_failed', problemOf());
  }, [finish]);
  const rebuilt = useRef(null);
  const lost = () => finish('lost', 'The connection to the screen was lost. Both must be on the home network.');
  const share = useShareOut({
    session, stream, onEvent,
    onLive() { rebuilt.current = null; setState(old => ({ ...old, phase: 'live' })); },
    onFailed() {
      if (rebuilt.current === session.callId) { lost(); return; }
      rebuilt.current = session.callId;
      setState(old => ({ ...old, phase: 'opening' }));
      share.rebuild().catch(lost);
    },
  });
  shareRef.current = share;

  /** From a press: Chrome opens its picker only for one. */
  const start = useCallback(async (target) => {
    if (run.current && !run.current.ended) return;
    const current = run.current = { ended: false };
    setState({ phase: 'choosing', target, problem: null, sound: false, ended: false });
    try {
      current.stream = await pickDisplay(() => !current.ended, true);
      if (!current.stream) return;
    } catch (error) {
      if (current.ended) return;
      current.ended = true;
      const { blocked, problem } = captureProblem(error);
      setReturned(old => ({ returned: old.returned + 1, blocked }));
      logger.info('screen-share.not-captured', { reason: error.name, message: error.message });
      setState({ phase: problem ? 'failed' : 'idle', target, sound: false, problem });
      return;
    }
    const [picture] = current.stream.getVideoTracks();
    picture.contentHint = 'motion';
    // Chrome's own "Stop sharing" bar, or the shared tab closed.
    picture.onended = () => finish('stopped_sharing');
    setStream(current.stream);
    setState({ phase: 'opening', target, problem: null, sound: current.stream.getAudioTracks().length > 0 });
    try {
      const attemptId = id('attempt');
      const lease = await DaysideAPI('api/v1/homeline/calls',
        { deviceId: target.id, attemptId, phonePeerId: id('phone'), kind: 'screen' }, 'POST');
      current.callId = lease.callId;
      if (current.ended) {
        await DaysideAPI(`api/v1/homeline/calls/${lease.callId}/end`, { reason: 'left' }, 'POST');
        return;
      }
      logger.info('screen-share.reserved', { callId: lease.callId, deviceId: target.id, surface: picture.getSettings?.().displaySurface ?? null });
      setSession({ ...lease, peerId: lease.phonePeerId, credential: lease.phoneCredential, peerRevision: 0 });
      await DaysideAPI(`api/v1/homeline/calls/${lease.callId}/wake`, {}, 'POST');
    } catch (error) {
      if (current.ended) return;
      logger.warn('screen-share.failed', { deviceId: target.id, status: error.status ?? null, reason: error.message });
      finish('failed', problemOf(error));
    }
  }, [finish, logger, pickDisplay]);

  useEffect(() => {
    if (state.phase !== 'opening') return undefined;
    const timer = setTimeout(() => finish('timed_out', 'The screen did not answer. Check that it is on and showing its home page, then try again.'), OPEN_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [finish, state.phase]);

  // Closing the window ends the share, so the screen goes back to what it had.
  useEffect(() => {
    const leave = () => finish('closed');
    window.addEventListener('pagehide', leave);
    return () => { window.removeEventListener('pagehide', leave); leave(); };
  }, [finish]);

  return { ...state, ...returned, stream, start, stop: () => finish('stopped') };
}
