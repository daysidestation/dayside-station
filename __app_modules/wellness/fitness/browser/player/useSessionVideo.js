import { useEffect, useRef } from 'react';

// Browse time belongs to the selection. Its media span belongs to the session,
// which can start much later, or change while the same player stays mounted.
export function useSessionVideo(session, contentId, logStart) {
  const sessionId = session?.sessionId;
  const selectedAt = useRef(0);
  const start = useRef(logStart);
  useEffect(() => { start.current = logStart; });
  useEffect(() => { selectedAt.current = Date.now(); }, [contentId]);

  useEffect(() => {
    if (!sessionId || !contentId || !session.logEvent) return;
    let recorded = false;
    const begin = () => {
      if (session.sessionId === sessionId) recorded = Boolean(start.current(contentId));
    };
    const remaining = selectedAt.current + 10_000 - Date.now();
    const timer = remaining > 0 ? setTimeout(begin, remaining) : null;
    if (!timer) begin();

    const close = () => {
      clearTimeout(timer);
      if (recorded && session.sessionId === sessionId) {
        recorded = false;
        session.logEvent('media_end', { contentId, source: 'video_player' });
      }
    };
    const unsubscribe = session.onPlaybackClosing?.(close);
    return () => {
      unsubscribe?.();
      close();
    };
  }, [session, sessionId, contentId]);
}
