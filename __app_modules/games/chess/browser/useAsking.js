import { useCallback, useEffect, useRef, useState } from 'react';
import { isAsking, isTurnedAway } from './liveChessView.js';
import { useLivePresence } from './useLiveChess.js';

/**
 * A visitor's request to join `game`, kept up while this page shows it: the station drops a request that is silent for
 * 30 seconds. It is withdrawn when the page closes, shows something else or has another player.
 * `{ asking, ranOut, cancel }`: `ranOut` after the station dropped it, until they ask again.
 */
export function useAsking({ game, playerId, secret, act }) {
  const gameId = game?.id;
  const asking = isAsking(game, playerId);
  useLivePresence({ gameId, by: playerId, secret, active: asking, act });
  const withdraw = useCallback(request => act('leave', request.gameId, { by: request.playerId, secret: request.secret }), [act]);

  // The request on this page, or null. The first effect runs its cleanup before the second one sets what comes next.
  const held = useRef(null);
  useEffect(() => {
    const onHide = () => { if (held.current) withdraw(held.current); };
    window.addEventListener('pagehide', onHide);
    return () => {
      window.removeEventListener('pagehide', onHide);
      const before = held.current;
      held.current = null;
      if (!before) return;
      // React may take a component down and put the same one straight back. That is not leaving.
      setTimeout(() => {
        const now = held.current;
        if (now?.gameId !== before.gameId || now.playerId !== before.playerId) withdraw(before);
      }, 0);
    };
  }, [gameId, playerId, withdraw]);
  useEffect(() => { held.current = asking ? { gameId, playerId, secret } : null; });

  // Who was asking for which game when it was last looked at, until this page takes it back.
  const was = useRef(null);
  const [lost, setLost] = useState(null);
  const open = game?.state === 'open' && !isTurnedAway(game, playerId);
  const request = `${gameId} ${playerId}`;
  useEffect(() => {
    if (asking) setLost(null);
    else if (open && was.current === request) setLost(request);
    was.current = asking ? request : null;
  }, [asking, open, request]);

  const cancel = () => {
    was.current = null;
    withdraw({ gameId, playerId, secret });
  };
  return { asking, ranOut: open && !asking && lost === request, cancel };
}
