import { useMemo } from 'react';
import { mountId, useDeviceActivity } from '../../../../../__capabilities/screen-host/browser/publishers.mjs';
import { useLiveChessGames } from '../useLiveChess.js';
import WatchedBoard from './WatchedBoard.jsx';
import { useGameInAddress } from './useGameInAddress.js';

/** The app a screen opens to show a live chess game (`chess-watch/<game id>`). It only ever watches. */
export default function ChessWatch({ gameId }) {
  const id = useMemo(mountId, [gameId]);
  // Whoever sent the game here learns from this that it is up, and that it is still this one when it is time to close it.
  useDeviceActivity(useMemo(() => (gameId ? {
    id, schema: 'scene.display', label: 'Chess', payload: { sceneId: 'chess-watch' },
    contexts: [{ schema: 'sharedSession', version: 1, payload: { activityId: id, sessionId: gameId, role: 'host' } }],
  } : null), [id, gameId]));
  const { game, lost } = useGameInAddress(gameId, useLiveChessGames());
  return <WatchedBoard game={game} lost={lost} />;
}
