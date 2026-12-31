import { useLiveChessGames } from '../useLiveChess.js';
import WatchedBoard from './WatchedBoard.jsx';
import { useGameInAddress } from './useGameInAddress.js';

/** The app a screen opens to show a live chess game (`chess-watch/<game id>`). It only ever watches. */
export default function ChessWatch({ gameId }) {
  const { game, lost } = useGameInAddress(gameId, useLiveChessGames());
  return <WatchedBoard game={game} lost={lost} />;
}
