import { useCallback, useMemo, useState } from 'react';
import { getHouseScreen, peekHandoff, takeHandoff } from '../../../../games/together/browser/together.mjs';
import ChessLobby from './ChessLobby.jsx';
import { PianoChessGame } from './PianoChessGame.jsx';
import { playerIdOf } from './PianoLiveChess.jsx';

/**
 * Chess. One game with two kinds of opponent: starting it opens the lobby, where the opponent is chosen. The computer
 * is the game as it has always been (PianoChessGame, untouched). A person at another screen is the same game on the
 * server's board (PianoLiveChess), which the host opens for us (`onPlayPerson`).
 *
 * There is no lobby for a host that cannot open a game with a person, for a page that is not one of the house's
 * screens, or when somebody comes back here from "play the computer instead" (they already chose).
 */
export function PianoChessEntry(props) {
  const { currentUser = null, playerName = null, activeNotes = null, onPlayPerson = null, houseScreen = null } = props;
  const screenId = houseScreen ?? getHouseScreen();
  const [computer, setComputer] = useState(() => (peekHandoff()?.mode === 'computer' ? Boolean(takeHandoff()) : false));
  const playComputer = useCallback(() => setComputer(true), []);
  const id = playerIdOf(currentUser);
  const player = useMemo(() => (id && id !== 'guest' ? { id, name: playerName || id } : null), [id, playerName]);

  // A visitor's offer opens the same live game as a person's, with nothing handed over: it offers itself.
  const onVisitor = useCallback(() => { takeHandoff(); onPlayPerson?.(); }, [onPlayPerson]);
  if (computer || !onPlayPerson || !screenId) return <PianoChessGame {...props} />;
  return (
    <ChessLobby screenId={screenId} player={player} activeNotes={activeNotes} onComputer={playComputer} onPerson={onPlayPerson} onVisitor={onVisitor} />
  );
}

export default PianoChessEntry;
