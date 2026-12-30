import { PianoKeyboard } from '../components/PianoKeyboard.jsx';
import { useHeldKeys } from './keyBoard.js';

/** One person's keys. `player` picks their colour, the same on both ends of the call. */
export function Keys({ board, label, player, ...props }) {
  const activeNotes = useHeldKeys(board);
  return <div className="lesson-keys" data-player={player} role="group" aria-label={label}><PianoKeyboard activeNotes={activeNotes} {...props} /></div>;
}

/** A person's name in the colour of their keys. */
export const Player = ({ player, children }) => <strong className="lesson-player" data-player={player}>{children}</strong>;
