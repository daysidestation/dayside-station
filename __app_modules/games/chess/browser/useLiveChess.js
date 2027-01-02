import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useWebSocketSubscription } from '../../../../frontend/src/hooks/useWebSocket.js';
import getLogger from '../../../../frontend/src/lib/logging/Logger.js';
import { LIVE_CHESS_BEAT_MS, LIVE_CHESS_TOPIC } from '../portable/liveChess.mjs';
import { createLiveChessApi, newerSnapshot } from './liveChessApi.js';

let cachedLogger;
const logger = () => (cachedLogger ||= getLogger().child({ component: 'chess-live' }));

/** How often the games are read again, whatever the bus says. */
export const LIVE_CHESS_POLL_MS = 5_000;

/**
 * Every live chess game the server knows, kept current three ways: a read on
 * mount, the `chess-live` topic, and a read every few seconds. The topic is the
 * fast path; the reads are why a missed message (a socket that reconnected a
 * moment too late) costs one poll rather than a stuck board.
 *
 * `act(action, id, body)` calls the server and merges whatever board comes
 * back, refusal or not. It never throws: `{ game, error }`.
 */
export function useLiveChessGames({ api: apiProp = null, fetchImpl, pollMs = LIVE_CHESS_POLL_MS, enabled = true } = {}) {
  const api = useMemo(() => apiProp ?? createLiveChessApi(fetchImpl), [apiProp, fetchImpl]);
  const [byId, setById] = useState(() => new Map());
  const [ready, setReady] = useState(false);

  const merge = useCallback((game) => {
    if (!game?.id) return;
    setById((current) => {
      const next = newerSnapshot(current.get(game.id), game);
      if (next === current.get(game.id)) return current;
      const copy = new Map(current);
      copy.set(game.id, next);
      return copy;
    });
  }, []);

  const forget = useCallback((id) => {
    setById((current) => {
      if (!current.has(id)) return current;
      const copy = new Map(current);
      copy.delete(id);
      return copy;
    });
  }, []);

  const refresh = useCallback(async () => {
    const answer = await api.list();
    if (!Array.isArray(answer.games)) return;
    setById((current) => {
      const copy = new Map();
      for (const game of answer.games) copy.set(game.id, newerSnapshot(current.get(game.id), game));
      return copy;
    });
    setReady(true);
  }, [api]);

  useEffect(() => {
    if (!enabled) return undefined;
    refresh();
    const timer = setInterval(refresh, pollMs);
    return () => clearInterval(timer);
  }, [enabled, pollMs, refresh]);

  useWebSocketSubscription(LIVE_CHESS_TOPIC, (message) => {
    if (enabled && message?.game?.id) merge(message.game);
  }, [enabled, merge]);

  const act = useCallback(async (action, id, body) => {
    const answer = await api[action](id, body);
    if (answer.game) merge(answer.game);
    if (answer.status === 404 && id) forget(id);
    if (answer.error) logger().info('chess.live.refused', { action, gameId: id ?? answer.game?.id ?? null, error: answer.error });
    return answer;
  }, [api, forget, merge]);

  const games = useMemo(() => [...byId.values()], [byId]);
  return { games, byId, ready, refresh, merge, act, api };
}

/**
 * "Still here", every few seconds while this player's game is open or being
 * played, and once more as soon as the screen is visible again. `onBeat` runs
 * with each beat (the tablet tells its page window it is in use).
 *
 * `present()` decides whether this beat is true. A screen that only beats on a
 * timer is "here" forever: a child who walks away from the tablet would never
 * read as away, so the player at the piano could never end the game.
 * Not beating is how a seat goes away. `secret` is a visitor's own, while they ask.
 */
export function useLivePresence({
  gameId, by, secret, active, act, beatMs = LIVE_CHESS_BEAT_MS, onBeat = null, present = null,
}) {
  const onBeatRef = useRef(onBeat);
  onBeatRef.current = onBeat;
  const presentRef = useRef(present);
  presentRef.current = present;
  useEffect(() => {
    if (!active || !gameId || !by) return undefined;
    const beat = () => {
      if (presentRef.current && !presentRef.current()) return;
      act('presence', gameId, { by, secret });
      try { onBeatRef.current?.(); } catch { /* the beat is what matters */ }
    };
    beat();
    const timer = setInterval(beat, beatMs);
    const onVisible = () => { if (typeof document === 'undefined' || document.visibilityState === 'visible') beat(); };
    document?.addEventListener?.('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document?.removeEventListener?.('visibilitychange', onVisible);
    };
  }, [act, active, beatMs, by, gameId, secret]);
}

export { logger as liveChessLogger };
