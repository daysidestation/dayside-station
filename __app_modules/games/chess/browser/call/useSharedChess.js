import { useMemo } from 'react';
import { useLiveChessGames, useLivePresence } from '../useLiveChess.js';

/** The game, as one end of the call sees it. It runs while the board is hidden too, so the seat stays taken. */
export function useSharedChess({ id }, { end }) {
  const { byId, ready, act } = useLiveChessGames();
  const game = byId.get(id) ?? null;
  // The person at the called screen offers and the caller joins, as a tablet joins a piano.
  const me = (end === 'caller' ? game?.guest : game?.host)?.id ?? null;
  useLivePresence({ gameId: id, by: me, active: game?.state === 'playing', act });
  return useMemo(() => ({ game, me, ready, act }), [act, game, me, ready]);
}
