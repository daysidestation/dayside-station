import { PartnerGame } from '../ChessPartner.jsx';
import './sharedChess.scss';

/** One end's board. The arrows stay with the call's own buttons, so a move is made by touch or mouse. */
export function SharedChess({ live: { game, me, ready, act } }) {
  return <div className="shared-chess">
    {game && me ? <PartnerGame game={game} playerId={me} act={act} keys={false} where="On the call" />
      : <p role="status">{ready ? 'This game is over.' : 'Setting up the board'}</p>}
  </div>;
}
