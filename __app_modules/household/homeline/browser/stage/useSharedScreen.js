import { useEffect, useMemo, useRef, useState } from 'react';
import getLogger from '../../../../../frontend/src/lib/logging/Logger.js';
import { useShareIn, useShareOut } from '../../../../../__capabilities/calling/browser/public.mjs';
import { useCall, useCallStage } from '../../../../../__capabilities/calling/browser/session.mjs';
import { adoptCapture, captureOf, shareRequest } from './captures.js';

const RETRY_MS = [2_000, 5_000, 10_000];
const JOIN_RETRY_MS = 2_000;

/** The caller's end: it holds the capture for as long as the item is open, also while the screen shows only the faces. */
function useSending(id, logger) {
  const { change } = useCallStage();
  const [capture] = useState(() => id && captureOf(id));
  const [session, setSession] = useState(null);
  const tries = useRef({ count: 0, timer: null });
  useEffect(() => {
    if (!capture) return undefined;
    const release = adoptCapture(capture);
    setSession(capture.session);
    const trying = tries.current;
    return () => { clearTimeout(trying.timer); setSession(null); release(); };
  }, [capture]);

  // Chrome's own "Stop sharing" bar, or the shared tab closed. The station ends the share with its item.
  useEffect(() => {
    if (!id) return undefined;
    const stop = reason => {
      logger.info('shared-screen.stopped', { shareId: id, reason });
      if (!change({ do: 'close', opening: id }) && capture) {
        shareRequest(capture.parent, '/end', { shareId: id }).catch(error => logger.warn('shared-screen.end-failed', { reason: error.message }));
      }
    };
    const picture = capture?.stream.getVideoTracks()[0];
    if (!picture || picture.readyState === 'ended') { stop('no_picture'); return undefined; }
    const ended = () => stop('stopped_sharing');
    picture.addEventListener('ended', ended);
    return () => picture.removeEventListener('ended', ended);
  }, [capture, change, id, logger]);

  const share = useShareOut({
    session, stream: capture?.stream ?? null,
    onLive() { tries.current.count = 0; logger.info('shared-screen.live', { shareId: id }); },
    onFailed() {
      const delay = RETRY_MS[tries.current.count++] ?? 15_000;
      logger.warn('shared-screen.failed-connection', { shareId: id, delay });
      clearTimeout(tries.current.timer);
      tries.current.timer = setTimeout(() => share.rebuild().catch(error => logger.warn('shared-screen.rebuild-failed', { reason: error.message })), delay);
    },
  });
  return { live: share.live, stream: capture?.stream ?? null };
}

/** The called end: it joins with its call's own credential, and shows what arrives. */
function useReceiving(id, logger) {
  const { session: parent } = useCall();
  const { callId, credential } = parent ?? {};
  const [session, setSession] = useState(null);
  useEffect(() => {
    if (!id || !callId) return undefined;
    let gone = false, timer;
    async function join() {
      try {
        const share = await shareRequest({ callId, credential }, '/join', { shareId: id });
        if (!gone) setSession({ ...share, peerRevision: 0 });
      } catch (error) {
        if (gone) return;
        logger.warn('shared-screen.join-failed', { shareId: id, status: error.status ?? null });
        // Gone at the station: its closed item is on the way.
        if (error.status !== 404) timer = setTimeout(join, JOIN_RETRY_MS);
      }
    }
    void join();
    return () => { gone = true; clearTimeout(timer); setSession(null); };
  }, [callId, credential, id, logger]);
  return useShareIn({ session });
}

/** One connection for one open item. Its result goes to the view as `live`. */
export function useSharedScreen({ id }, { end }) {
  const logger = useMemo(() => getLogger().child({ component: 'shared-screen', end }), [end]);
  const sending = useSending(end === 'caller' ? id : null, logger);
  const receiving = useReceiving(end === 'called' ? id : null, logger);
  return end === 'caller' ? { ...sending, mine: true } : { ...receiving, mine: false };
}
