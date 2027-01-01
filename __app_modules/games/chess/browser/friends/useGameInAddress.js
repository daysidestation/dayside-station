import { useEffect, useState } from 'react';
import { liveChessLogger } from '../useLiveChess.js';

/** How long the last board stays, or a game is looked for, while the station does not have it. */
export const GAME_LOST_AFTER_MS = 120_000;

/**
 * One game by its id, out of the station's games (`live`, from useLiveChessGames), and `lost` once the station has not had it for two minutes.
 *
 * A station that restarts has no games until the piano hands its own back under the same id, so a list without the
 * game, or no answer at all, leaves the last board where it is. A finished game keeps showing how it ended, although
 * the station forgets it after a while.
 */
export function useGameInAddress(gameId, { byId }) {
  const [last, setLast] = useState({ id: null, game: null, lost: false });

  // Every answer from the station makes a new `byId`, also when the board in it is the same. So each answer that has
  // the game starts the two minutes again, and an answer without it, or none, lets them run.
  useEffect(() => {
    const game = byId.get(gameId);
    if (game) setLast({ id: gameId, game, lost: false });
  }, [byId, gameId]);

  const { game, lost } = last.id === gameId ? last : { game: byId.get(gameId) ?? null, lost: false };
  const waiting = !lost && game?.state !== 'ended';
  useEffect(() => {
    if (!waiting) return undefined;
    const timer = setTimeout(() => {
      liveChessLogger().info('chess.live.lost', { gameId });
      setLast({ id: gameId, game: null, lost: true });
    }, GAME_LOST_AFTER_MS);
    return () => clearTimeout(timer);
  }, [gameId, last, waiting]);

  return { game, lost };
}
