import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useWebSocketSubscription } from '../../../../frontend/src/hooks/useWebSocket.js';
import { TOGETHER_TOPIC } from '../../../../shared/contracts/games/together.mjs';
import { createTogetherApi } from './togetherApi.js';

/** How often a screen reads its own queue, whatever the bus says: the bus is the fast path, this catches a lost frame. */
export const TOGETHER_POLL_MS = 1_000;

const NOTHING = Object.freeze({ shown: null, queued: 0, out: null });

/**
 * This screen's side of the invitations: the invitation to answer (`shown`), how many wait behind it (`queued`) and
 * the one this screen sent (`out`). Read on mount, pushed on the `game-together` topic (a frame about another screen
 * is ignored), and read again every second while `enabled`, so a lost frame costs one read. `ready` is true once the
 * station has answered; `ok` goes false when it stops answering, and then nothing claims more than is known.
 */
export function useTogether({ screenId, enabled = true, api: apiProp = null, fetchImpl, pollMs = TOGETHER_POLL_MS } = {}) {
  const api = useMemo(() => apiProp ?? createTogetherApi({ fetchImpl }), [apiProp, fetchImpl]);
  const [view, setView] = useState(NOTHING);
  const [ready, setReady] = useState(false);
  const [ok, setOk] = useState(true);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);

  const refresh = useCallback(async () => {
    if (!screenId) return null;
    const answer = await api.screen(screenId);
    if (!live.current) return null;
    if (answer.error) { setOk(false); return null; }
    setOk(true);
    setReady(true);
    const next = { shown: answer.shown ?? null, queued: answer.queued ?? 0, out: answer.out ?? null };
    setView(next);
    return next;
  }, [api, screenId]);

  useEffect(() => {
    if (!enabled || !screenId) return undefined;
    refresh();
    const timer = setInterval(refresh, pollMs);
    return () => clearInterval(timer);
  }, [enabled, pollMs, refresh, screenId]);

  useWebSocketSubscription(TOGETHER_TOPIC, (message) => {
    if (!enabled || message?.event !== 'screen' || message.screenId !== screenId || !message.state) return;
    setView({ shown: message.state.shown ?? null, queued: message.state.queued ?? 0, out: message.state.out ?? null });
    setReady(true);
  }, [enabled, screenId]);

  return { ...view, api, ready, ok, refresh };
}

export default useTogether;
