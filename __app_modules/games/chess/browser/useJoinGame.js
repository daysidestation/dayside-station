import { useCallback, useEffect, useRef, useState } from 'react';
import { isAsking } from './liveChessView.js';
import { liveChessLogger } from './useLiveChess.js';

/** What a refused Join says, by the server's refusal code. Only one with `retry` may change when it is pressed again. */
const JOIN_REFUSALS = {
  not_open: { text: 'That game has already started.' },
  visitor_refused: { text: 'Not this time.' },
  nobody_to_ask: { text: "Visitors can't join this game." },
  too_many_asking: { text: 'Others are asking too. Try again in a minute.', retry: true },
};
const JOIN_FAILED = { text: "Couldn't join. Try again.", retry: true };
const JOIN_GONE = { text: 'That game is not there any more.' };

/** The host left, nobody came in time, or the station restarted and no longer knows the game. */
export const GAME_GONE = JOIN_GONE.text;
const isGone = ({ status, game }) => status === 404 || game?.state === 'ended';

/** `here()` says whether this component is still up, showing the same `what`. */
export function useHere(what) {
  const shown = useRef(null);
  useEffect(() => {
    shown.current = { what };
    return () => { shown.current = null; };
  }, [what]);
  return useCallback(() => shown.current?.what === what && shown.current !== null, [what]);
}

/**
 * Joining an offered game: `join(game, player, deviceId, here)` answers whether the station took it: this player has the seat, or is
 * a visitor now asking for it. When nobody is `here()` any more to hear the answer, a
 * visitor's request is taken back, and a game that started with them is left, unless this page shows it (`shownId`).
 * One join at a time, so a double tap asks once. `refusalFor(id)` is `{ text, retry, gone }` after a refused one, until
 * the next join or `clear()`. `gone` stops applying once the station's games (`byId`) have the game again,
 * on offer or under way.
 */
export function useJoinGame(act, byId, shownId = null) {
  const shown = useRef(null);
  useEffect(() => {
    shown.current = shownId;
    return () => { shown.current = null; };
  }, [shownId]);
  const [refused, setRefused] = useState(null);
  const [joining, setJoining] = useState(false);
  const busy = useRef(false);
  const join = useCallback(async (game, player, deviceId = null, here = () => true) => {
    if (busy.current) return false;
    busy.current = true;
    setJoining(true);
    setRefused(null);
    liveChessLogger().info('chess.live.join', { gameId: game.id, player: player.id });
    try {
      const answer = await act('join', game.id, { player, deviceId });
      if (!answer?.error) {
        const guest = answer?.game?.guest;
        const visiting = isAsking(answer?.game, player.id) || (guest?.visitor && guest.id === player.id);
        if (visiting && !here() && shown.current !== game.id) act('leave', game.id, { by: player.id, secret: player.secret });
        return true;
      }
      const gone = isGone(answer);
      const { text, retry = false } = gone ? JOIN_GONE : JOIN_REFUSALS[answer.error] ?? JOIN_FAILED;
      setRefused({ gameId: game.id, gone, text, retry });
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
