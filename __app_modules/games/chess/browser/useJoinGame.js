import { useCallback, useRef, useState } from 'react';
import { liveChessLogger } from './useLiveChess.js';

/** What a refused Join says, by the server's refusal code. Asking again would not change these. */
const JOIN_REFUSALS = {
  out_of_time: 'No game time left today.',
  not_open: 'That game has already started.',
};
const JOIN_FAILED = "Couldn't join. Try again.";

/**
 * Joining an offered game: `join(game, player, deviceId)` answers whether this player got the seat.
 * One join at a time, so a double tap asks once. `refusalFor(id)` is `{ text, retry }` after a refused one.
 */
export function useJoinGame(act) {
  const [refused, setRefused] = useState(null);
  const [joining, setJoining] = useState(false);
  const busy = useRef(false);
  const join = useCallback(async (game, player, deviceId = null) => {
    if (busy.current) return false;
    busy.current = true;
    setJoining(true);
    setRefused(null);
    liveChessLogger().info('chess.live.join', { gameId: game.id, player: player.id });
    try {
      const answer = await act('join', game.id, { player, deviceId });
      if (!answer?.error) return true;
      const text = JOIN_REFUSALS[answer.error];
      setRefused({ gameId: game.id, text: text ?? JOIN_FAILED, retry: !text });
      return false;
    } finally {
      busy.current = false;
      setJoining(false);
    }
  }, [act]);
  const refusalFor = (id) => (refused?.gameId === id ? refused : null);
  return { join, joining, refusalFor };
}
