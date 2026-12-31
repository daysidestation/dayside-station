import { useEffect, useRef, useState } from 'react';
import { IconScreenShare } from '@tabler/icons-react';
import { Button } from '@/lib/ui';
import getLogger from '../../../../../frontend/src/lib/logging/Logger.js';
import { useDisplayPicker } from '../../../../../__capabilities/calling/browser/public.mjs';
import { useCall } from '../../../../../__capabilities/calling/browser/session.mjs';
import { CaptureHelp } from '../screen/CaptureHelp.jsx';
import { captureProblem } from '../screen/captureProblem.js';
import { keepCapture, letGo, shareRequest } from './captures.js';

/** The browser asks first. The station hears of a share only once there is a picture, so a cancelled choice leaves nothing behind. */
export function ScreenPicker({ onPick }) {
  const { session } = useCall();
  const pickDisplay = useDisplayPicker();
  const [state, setState] = useState({ busy: false, problem: null });
  const [help, setHelp] = useState({ returned: 0, blocked: false });
  const here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);

  async function choose() {
    const logger = getLogger().child({ component: 'shared-screen', callId: session.callId });
    const parent = session;
    setState({ busy: true, problem: null });
    let stream;
    try { stream = await pickDisplay(() => here.current, true); }
    catch (error) {
      logger.info('shared-screen.not-captured', { reason: error.name, message: error.message });
      if (!here.current) return;
      const { blocked, problem } = captureProblem(error);
      setHelp(old => ({ returned: old.returned + 1, blocked }));
      setState({ busy: false, problem });
      return;
    }
    if (!stream) return;
    const [picture] = stream.getVideoTracks();
    picture.contentHint = 'motion';
    try {
      const share = await shareRequest(parent, '');
      keepCapture({ parent, session: { ...share, peerRevision: 0 }, stream });
      logger.info('shared-screen.started', { shareId: share.callId, surface: picture.getSettings?.().displaySurface ?? null, sound: stream.getAudioTracks().length > 0 });
      // Unmounted meanwhile: nobody opens it, and the capture is let go by itself.
      if (here.current) onPick({ id: share.callId, opening: share.callId, title: 'Shared screen' });
    } catch (error) {
      letGo(stream);
      logger.warn('shared-screen.failed', { status: error.status ?? null, reason: error.message });
      if (here.current) setState({ busy: false, problem: error.status === 409 ? 'A screen is already shared in this call. Stop that one first.' : 'The share did not start. Try again.' });
    }
  }

  if (!navigator.mediaDevices?.getDisplayMedia) return <p role="status">This browser cannot share its screen. Use Chrome on a computer.</p>;
  return <>
    <Button disabled={state.busy || !session} onClick={choose}><IconScreenShare aria-hidden="true" size={18} /> Choose what to share</Button>
    <p>Pick a tab, a window or the whole screen. For sound, pick a tab and turn on its audio. Protected video, such as Netflix, shows as black.</p>
    {state.problem && <p role="alert">{state.problem}</p>}
    <CaptureHelp returned={help.returned} blocked={help.blocked} />
  </>;
}
