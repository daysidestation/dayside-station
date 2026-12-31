import { useEffect, useMemo, useState } from 'react';
import getLogger from '../../../../../frontend/src/lib/logging/Logger.js';
import { openRoomMicrophone } from './roomMicrophone.js';

/** What the piano sends in a call (`useCapture` of CallSession): the tablet's own microphone, and no camera. */
export function useRoomMicrophone({ callId, remoteStream }) {
  const logger = useMemo(() => getLogger().child({ component: 'piano-lesson-call' }), []);
  const [microphone, setMicrophone] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let gone = false, opened;
    setFailed(false);
    openRoomMicrophone().then(value => {
      if (gone) { value.close(); return; }
      opened = value;
      setMicrophone(value);
      logger.info('lesson-call.microphone', { callId, label: value.label, ducking: value.ducking });
    }).catch(error => {
      logger.warn('lesson-call.microphone-failed', { reason: error.name });
      if (!gone) setFailed(true);
    });
    return () => {
      gone = true;
      if (opened) { logger.info('lesson-call.microphone-closed', { callId, ducks: opened.ducks() }); opened.close(); }
      setMicrophone(null);
    };
  }, [callId, logger]);
  // The teacher's voice from the speaker is kept out of the microphone.
  useEffect(() => { microphone?.listen(remoteStream); }, [microphone, remoteStream]);
  return { voice: microphone?.track ?? null, problem: failed ? 'The microphone did not open, so they cannot hear you.' : null };
}
