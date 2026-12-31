import { useCallback, useRef, useState } from 'react';
import { liveChessLogger } from './useLiveChess.js';

/** What a refused Join says, by the server's refusal code. Asking again would not change these. */
const JOIN_REFUSALS = {
  out_of_time: 'No game time left today.',
  not_open: 'That game has already started.',
};
const JOIN_FAILED = "Couldn't join. Try again.";
const JOIN_GONE = 'That game is not there any more.';

/** The host left, nobody came in time, or the station restarted and no longer knows the game. */
const isGone = ({ status, game }) => status === 404 || game?.state === 'ended';

/**
 * Joining an offered game: `join(game, player, deviceId)` answers whether this player got the seat.
 * One join at a time, so a double tap asks once. `refusalFor(id)` is `{ text, retry, gone }` after a refused one, until
 * the next join or `clear()`. `gone` stops applying once the station's games (`byId`) have the game again,
 * on offer or under way.
 */
export function useJoinGame(act, byId) {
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
      const gone = isGone(answer);
      const text = gone ? JOIN_GONE : JOIN_REFUSALS[answer.error];
      setRefused({ gameId: game.id, gone, text: text ?? JOIN_FAILED, retry: !text });
      return false;
    } finally {
      busy.current = false;
      setJoining(false);
    }
  }, [act]);
  const clear = useCallback(() => setRefused(null), []);
  const refusalFor = (id) => {
    const known = byId?.get(id);
    if (refused?.gameId !== id || (refused.gone && known && known.state !== 'ended')) return null;
    return refused;
  };
  return { join, joining, refusalFor, clear };
}
