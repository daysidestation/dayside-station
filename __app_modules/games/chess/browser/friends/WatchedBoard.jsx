import { IconChessKnight } from '@tabler/icons-react';
import ProfileAvatar from '../../../../../frontend/src/lib/identity/ProfileAvatar.jsx';
import ChessBoard from '../ChessBoard.jsx';
import { boardStatusOf, headlineForWatcher, lastMoveOf, moveInWords, seatOf } from '../liveChessView.js';
import './WatchedBoard.scss';

const NO_PIECES = '8/8/8/8/8/8/8/8 w - - 0 1';

/** A visitor has no picture of their own, so the house picture is asked for at once. */
export const SeatPicture = ({ seat }) => (
  <span aria-hidden="true" className="chess-seat-picture"><ProfileAvatar id={seat.visitor ? null : seat.id} name={seat.name} size={256} /></span>
);

function Seat({ game, color }) {
  const seat = [game.host, game.guest].find(player => player?.color === color);
  if (!seat) return null;
  const playing = game.state === 'playing';
  return (
    <div className="watched-chess__seat" data-color={color} data-turn={(playing && game.turn === color) || undefined}>
      <SeatPicture seat={seat} />
      <div className="watched-chess__who">
        <strong>{seat.name}</strong>
        <span className="watched-chess__color">{color === 'w' ? 'White' : 'Black'}</span>
        {playing && seat.away && <span className="watched-chess__away">Stepped away</span>}
      </div>
    </div>
  );
}

/**
 * A live chess game for somebody who is not playing it: a view and nothing else. It has nothing to press or focus,
 * and sends no move and no presence. `game` is null while it is looked for, and `lost` is when to stop looking.
 */
export default function WatchedBoard({ game, lost }) {
  if (lost) {
    return (
      <section className="watched-chess" aria-label="Chess">
        <div className="watched-chess__lost"><IconChessKnight aria-hidden="true" /><p role="status">This game is over</p></div>
      </section>
    );
  }
  const last = game?.moves.at(-1);
  return (
    <section className="watched-chess" aria-label="Chess">
      <div className="watched-chess__stage">
        <ChessBoard
          className="watched-chess__board"
          fen={game?.fen ?? NO_PIECES}
          status={boardStatusOf(game)}
          lastMove={lastMoveOf(game)}
          promotedSquare={last?.promotion ? last.to : null}
        />
        {game && <Seat game={game} color="b" />}
        <div className="watched-chess__words">
          <p className="watched-chess__headline" role="status">{game ? headlineForWatcher(game) : 'Looking for the game'}</p>
          {last && <p className="watched-chess__last">{`${seatOf(game, last.by).name} ${moveInWords(last)}`}</p>}
        </div>
        {game && <Seat game={game} color="w" />}
      </div>
    </section>
  );
}
