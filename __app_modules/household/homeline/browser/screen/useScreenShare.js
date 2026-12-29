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
import { useWebRTCPeer } from '../../../../../frontend/src/modules/Input/hooks/useWebRTCPeer.js';
import { useCallSignaling } from '../call/useCallSignaling.js';

/** A TV that was off takes a while to start. */
export const OPEN_TIMEOUT_MS = 75_000;
/** A home network carries this easily; Chrome's own limit blurs moving pictures. */
const MAX_BITRATE = 12_000_000;
/** No household screen shows more than this, and a larger picture is too much for the computer to send. */
const CAPTURE = { video: { frameRate: { ideal: 30 }, width: { max: 1920 }, height: { max: 1080 } }, audio: true };

const problemOf = error => ({
  409: 'That screen is already in use. Stop what is being shared or the call on it, then try again.',
  401: 'Screen sharing works on the home network.',
  403: 'You are not allowed to share to that screen.',
}[error?.status] ?? 'The screen could not be opened. Check that it is on, then try again.');

const id = prefix => `${prefix}-${crypto.randomUUID()}`;

// Browser permission prompts cannot be dismissed by script. A late choice
// must release the device without starting a sender or reserving a screen.
export function useDisplayPicker() {
  return useCallback(async (current, audio = false) => {
    const stream = await navigator.mediaDevices.getDisplayMedia({ ...CAPTURE, audio });
    if (current()) return stream;
    stream.getTracks().forEach(track => track.stop());
    return null;
  }, []);
}

export function useScreenShare() {
  const pickDisplay = useDisplayPicker();
  const logger = useMemo(() => getLogger().child({ component: 'ScreenShare' }), []);
  const [state, setState] = useState({ phase: 'idle', target: null, problem: null, sound: false });
  // Chrome's window closed with nothing picked: how often, and whether the computer itself refused.
  const [returned, setReturned] = useState({ returned: 0, blocked: false });
  const [stream, setStream] = useState(null);
  const [session, setSession] = useState(null);
  const peer = useWebRTCPeer(stream);
  const run = useRef(null); // { stream, callId, ended }: what this share holds, so that it can always be let go
  const signalingRef = useRef(null);
  const peerRef = useRef(peer); peerRef.current = peer;

  const finish = useCallback((reason, problem = null) => {
    const current = run.current;
    if (!current || current.ended) return;
    current.ended = true;
    current.stream?.getTracks().forEach(track => { track.onended = null; track.stop(); });
    if (current.callId) {
      signalingRef.current?.send('hangup', { reason });
      DaysideAPI(`api/v1/homeline/calls/${current.callId}/end`, { reason }, 'POST', { keepalive: true })
        .catch(error => logger.warn('screen-share.end-failed', { callId: current.callId, reason: error.message }));
    }
    logger.info('screen-share.ended', { callId: current.callId ?? null, reason });
    peerRef.current.reset();
    setSession(null);
    setStream(null);
    setState(old => ({ ...old, phase: problem ? 'failed' : 'idle', problem, ended: true }));
  }, [logger]);

  const onEvent = useCallback(event => {
    if (event.type === 'hangup' && event.reason === 'other_screen') finish('other_screen', 'That TV was switched on or off, so the other screen in the room took over. Share again to use it.');
    else if (event.type === 'hangup') finish('closed_on_screen');
    else if (event.type === 'error') finish('signaling_failed', problemOf());
  }, [finish]);
  const signaling = useCallSignaling({ role: 'phone', session, peer, onEvent });
  signalingRef.current = signaling;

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
      // Cancel is NotAllowedError. AbortError is the computer not starting the picture that was picked.
      // Chrome names the system when the computer's own setting refused it.
      const blocked = error.name === 'NotAllowedError' && /by system/i.test(error.message);
      const declined = error.name === 'NotAllowedError' && !blocked;
      setReturned(old => ({ returned: old.returned + 1, blocked }));
      logger.info('screen-share.not-captured', { reason: error.name, message: error.message });
      setState({ phase: declined ? 'idle' : 'failed', target, sound: false,
        problem: declined ? null : blocked ? 'This computer does not let Chrome record the screen.' : 'This computer did not start capturing what you picked. Try a Chrome tab, or restart the computer to share a whole screen.' });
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

  const rebuilt = useRef(null);
  const connection = peer.connectionState;
  useEffect(() => {
    if (!session) return;
    if (connection === 'connected') {
      signalingRef.current.send('media-verified', { video: true });
      for (const sender of peerRef.current.pcRef.current?.getSenders() ?? []) {
        if (sender.track?.kind !== 'video') continue;
        const parameters = sender.getParameters();
        if (!parameters.encodings?.length) continue;
        parameters.encodings[0].maxBitrate = MAX_BITRATE;
        // Text must stay readable: a busy computer sends fewer pictures, never smaller ones.
        parameters.degradationPreference = 'maintain-resolution';
        sender.setParameters(parameters).catch(error => logger.warn('screen-share.bitrate', { reason: error.message }));
      }
      rebuilt.current = null;
      setState(old => ({ ...old, phase: 'live' }));
    } else if (connection === 'failed') {
      if (rebuilt.current === session.callId) { finish('lost', 'The connection to the screen was lost. Both must be on the home network.'); return; }
      rebuilt.current = session.callId;
      setState(old => ({ ...old, phase: 'opening' }));
      signalingRef.current.rebuild().catch(() => finish('lost', 'The connection to the screen was lost. Both must be on the home network.'));
    }
  }, [connection, finish, logger, session]);

  // Closing the window ends the share, so the screen goes back to what it had.
  useEffect(() => {
    const leave = () => finish('closed');
    window.addEventListener('pagehide', leave);
    return () => { window.removeEventListener('pagehide', leave); leave(); };
  }, [finish]);

  return { ...state, ...returned, stream, start, stop: () => finish('stopped') };
}
