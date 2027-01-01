import { mountId, useDeviceActivity } from '../../../../__capabilities/screen-host/browser/publishers.mjs';
import { LIVE_CHESS_TOPIC } from '../../../../shared/contracts/games/liveChess.mjs';
import { staysHere } from '../../../../shared/contracts/device-activity/moving.mjs';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ChessBoard from "./ChessBoard.jsx";
import { pieceSource } from "./pieceAssets.js";
import ProfileAvatar from '../../../../frontend/src/lib/identity/ProfileAvatar.jsx';
import {
  boardStatusOf, currentGameFor, destinationsFrom, headlineFor, isMyTurn, lastMoveOf, mayEnd, offersFor,
  partnerOf, seatOf, takenBy, tapSquare,
} from "./liveChessView.js";
import { liveChessLogger, useLivePresence } from "./useLiveChess.js";
import { PartnerPlace } from "./call/CallerSeat.jsx";
import "./ChessPartner.scss";

const COLOR_NAMES = { w: 'White', b: 'Black' };

/**
 * How long a child may go without touching the tablet, on their own move,
 * before this screen stops saying they are here. The same two minutes as the
 * tablet's page window (webview.closeIdleSec): past it the seat reads as away,
 * the partner at the piano can end the game, and the window may close.
 */
export const PARTNER_IDLE_MS = 120_000;

/** What a refused Join says, by the server's refusal code. */
const JOIN_REFUSALS = {
  out_of_time: 'No game time left today.',
  not_open: 'That game has already started.',
};
const JOIN_FAILED = "Couldn't join. Try again.";

/** The game this player's screen shows: being played, or ended and not yet put away. */
export function shownGameFor(games, playerId, dismissed = new Set()) {
  const current = currentGameFor(games, playerId);
  return current && !dismissed.has(current.id) ? current : null;
}
const FILES = 'abcdefgh';

/** The square one step from `square` in screen terms, for a board facing `color`. */
function stepSquare(square, key, color) {
  let file = FILES.indexOf(square[0]);
  let rank = Number(square[1]);
  const flip = color === 'b' ? -1 : 1;
  if (key === 'ArrowLeft') file -= flip;
  if (key === 'ArrowRight') file += flip;
  if (key === 'ArrowUp') rank += flip;
  if (key === 'ArrowDown') rank -= flip;
  if (file < 0 || file > 7 || rank < 1 || rank > 8) return square;
  return `${FILES[file]}${rank}`;
}

/**
 * The tablet's side of a live chess game against a player at the piano.
 *
 * Partnered only (owner, 2026-12-15): there is no game here without someone at
 * the piano offering one. With no offer and no game it renders nothing.
 *
 * - An offer from someone else: who is asking, and Join (when `canJoin`; the
 *   host page decides, e.g. school first). Otherwise why not, plainly.
 * - This player's game: the board, by touch (tap a piece, tap where it goes),
 *   and by a game pad or keys (arrows move a cursor, Enter or A taps).
 *
 * The server holds the game (`live`, from useLiveChessGames). A move is sent and
 * the board waits for the server's answer; a refused move just leaves the board
 * as the server says it is.
 */
export default function ChessPartner({
  playerId, playerName = null, live, canJoin = true, lockedReason = null, deviceId = null, onBeat = null,
  // A host that lays its page out around the game keeps which finished games
  // were put away; otherwise this component keeps it.
  dismissed: dismissedProp = null, onDismiss = null,
}) {
  const [ownDismissed, setOwnDismissed] = useState(() => new Set());
  const dismissed = dismissedProp ?? ownDismissed;
  const dismiss = onDismiss ?? ((id) => setOwnDismissed((s) => new Set(s).add(id)));
  const games = live?.games ?? [];
  const game = shownGameFor(games, playerId, dismissed);
  const matchId = game?.id;
  const activityId = useMemo(mountId,[matchId]);
  const turn = game?.state === 'playing' && COLOR_NAMES[game.turn];
  useDeviceActivity(useMemo(() => matchId ? {
    id:activityId,schema:'game.session',focused:true,label:'Chess with a friend',
    payload:{gameId:LIVE_CHESS_TOPIC,title:'Chess with a friend',phase:game.state === 'ended' ? 'result' : 'playing',...(turn && {turn})},
    contexts:[{schema:'sharedSession',version:1,payload:{activityId,sessionId:matchId,role:'partner'}},
      ...(game.state === 'ended' ? [] : [staysHere(activityId)])],
  } : null,[activityId,matchId,turn,game?.state]));
  const offers = offersFor(games, playerId);

  // Touch or a key on this screen is the child being here. Waiting on the
  // partner's move needs no touch, so only this child's own turn can go idle.
  const lastInputRef = useRef(Date.now());
  useEffect(() => {
    const seen = () => { lastInputRef.current = Date.now(); };
    window.addEventListener('pointerdown', seen, true);
    window.addEventListener('keydown', seen, true);
    return () => {
      window.removeEventListener('pointerdown', seen, true);
      window.removeEventListener('keydown', seen, true);
    };
  }, []);
  // A move arriving starts this child's clock afresh: idle is measured from the
  // later of their last touch and the moment the turn became theirs, so a long
  // turn at the piano never makes them "away" the instant their move comes.
  const plies = game?.moves?.length ?? 0;
  useEffect(() => { lastInputRef.current = Date.now(); }, [game?.id, plies]);
  const gameRef = useRef(game);
  gameRef.current = game;
  const present = useCallback(() => (
    !isMyTurn(gameRef.current, playerId) || Date.now() - lastInputRef.current < PARTNER_IDLE_MS
  ), [playerId]);

  useLivePresence({
    gameId: game?.id, by: playerId, active: game?.state === 'playing', act: live?.act, onBeat, present,
  });

  const [joinRefusal, setJoinRefusal] = useState(null);

  if (game) {
    return (
      <PartnerGame
        game={game}
        playerId={playerId}
        act={live.act}
        onDone={() => dismiss(game.id)}
        Place={PartnerPlace}
      />
    );
  }
  if (!offers.length) return null;
  const offer = offers[0];
  const refusal = joinRefusal?.gameId === offer.id ? joinRefusal.text : null;
  return (
    <section className="chess-partner chess-partner--offer" aria-label="Chess">
      <ProfileAvatar id={offer.host.id} name={offer.host.name} size={96} />
      <div className="chess-partner__offer-text">
        <p className="chess-partner__headline" role="status">{`${offer.host.name} wants to play chess`}</p>
        <p className="chess-partner__note">
          {refusal || (canJoin ? 'At the piano, against you.' : (lockedReason || 'Not right now.'))}
        </p>
      </div>
      {canJoin && refusal !== JOIN_REFUSALS.out_of_time && (
        <button
          type="button"
          className="chess-partner__join"
          // A game pad's A (or Enter) presses the focused button.
          autoFocus
          onClick={async () => {
            liveChessLogger().info('chess.live.join', { gameId: offer.id, player: playerId });
            setJoinRefusal(null);
            const answer = await live.act('join', offer.id, { player: { id: playerId, name: playerName || playerId }, deviceId });
            if (answer?.error) {
              setJoinRefusal({ gameId: offer.id, text: JOIN_REFUSALS[answer.error] ?? JOIN_FAILED });
            }
          }}
        >
          {refusal === JOIN_FAILED ? 'Try again' : 'Join'}
        </button>
      )}
    </section>
  );
}

const JustThePartner = ({ children }) => children;

/**
 * The board of a live game, for one of its two players.
 *
 * @param {boolean} [keys] the arrows move a cursor over the board
 * @param {string} [where] where the partner is
 * @param {Function} [onDone] puts a finished game away
 * @param {Function} [Place] what surrounds the partner's card
 */
export function PartnerGame({ game, playerId, act, onDone, keys = true, where = 'At the piano', Place = JustThePartner }) {
  const seat = seatOf(game, playerId);
  const partner = partnerOf(game, playerId);
  const color = seat?.color ?? 'w';
  const myTurn = isMyTurn(game, playerId);
  const [selected, setSelected] = useState(null);
  const [sending, setSending] = useState(false);
  const [cursor, setCursor] = useState(null);
  const [confirmResign, setConfirmResign] = useState(false);

  // A new position clears whatever was held.
  useEffect(() => { setSelected(null); }, [game.fen]);

  const tap = useCallback(async (square) => {
    if (!myTurn || sending) return;
    const next = tapSquare({ fen: game.fen, color, selected }, square);
    setSelected(next.selected);
    if (!next.move) return;
    setSending(true);
    const ply = game.moves.length;
    liveChessLogger().info('chess.live.move-sent', { gameId: game.id, by: playerId, ply, ...next.move });
    const answer = await act('move', game.id, { by: playerId, ply, ...next.move });
    if (answer.error) liveChessLogger().warn('chess.live.move-refused', { gameId: game.id, ply, error: answer.error });
    setSending(false);
  }, [act, color, game.fen, game.id, game.moves.length, myTurn, playerId, selected, sending]);

  // Arrows move a cursor over the board; Enter, Space or a pad's A taps it.
  useEffect(() => {
    if (!keys || game.state !== 'playing') return undefined;
    const onKey = (event) => {
      if (event.target?.closest?.('button')) return;
      if (event.key.startsWith('Arrow')) {
        event.preventDefault();
        setCursor((c) => stepSquare(c || (color === 'w' ? 'e2' : 'e7'), event.key, color));
      } else if ((event.key === 'Enter' || event.key === ' ') && cursor) {
        event.preventDefault();
        tap(cursor);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [color, cursor, game.state, keys, tap]);

  const destinations = useMemo(() => destinationsFrom(game.fen, selected), [game.fen, selected]);
  const ended = game.state === 'ended';
  const endable = mayEnd(game, playerId);
  const played = (id) => game.moves.filter((move) => move.by === id).at(-1)?.san;

  return (
    <section className="chess-partner chess-partner--game" aria-label="Chess">
      <div className="chess-partner__table">
        <div className="chess-partner__half chess-partner__half--partner" data-turn={(game.state === 'playing' && !myTurn) || undefined}>
          <Place partnerId={partner?.id}>{partner && (
            <Player player={partner} fen={game.fen} played={played(partner.id)}>
              <p className="chess-partner__headline">{partner.name}</p>
              <p className="chess-partner__note">
                {partner.away && !ended ? 'Stepped away' : `${where}, ${COLOR_NAMES[partner.color] ?? ''}`}
              </p>
            </Player>
          )}</Place>
        </div>
        <ChessBoard
          fen={game.fen}
          status={boardStatusOf(game)}
          orientation={color === 'b' ? 'black' : 'white'}
          selected={selected}
          destinations={destinations}
          lastMove={lastMoveOf(game)}
          cursorSquare={cursor}
          promotedSquare={game.moves.at(-1)?.promotion ? game.moves.at(-1).to : null}
          onSelect={myTurn && !sending ? tap : null}
          className="chess-partner__board"
        />
        <div className="chess-partner__half chess-partner__half--me" data-turn={myTurn || undefined}>
          <Player player={seat ?? { id: playerId }} fen={game.fen} played={played(playerId)}>
            <p className="chess-partner__headline" role="status">{headlineFor(game, playerId)}</p>
            <p className="chess-partner__note">{`You play ${COLOR_NAMES[color]}`}</p>
          </Player>
          <div className="chess-partner__actions">
            {!ended && !confirmResign && (
              <button type="button" className="chess-partner__quiet" onClick={() => setConfirmResign(true)}>Resign</button>
            )}
            {!ended && confirmResign && (
              <>
                <span className="chess-partner__ask">Give up this game?</span>
                <button
                  type="button"
                  className="chess-partner__go"
                  onClick={() => { setConfirmResign(false); act('resign', game.id, { by: playerId }); }}
                >
                  Yes, resign
                </button>
                <button type="button" className="chess-partner__quiet" onClick={() => setConfirmResign(false)}>Keep playing</button>
              </>
            )}
            {endable && (
              <button type="button" className="chess-partner__go" onClick={() => act('end', game.id, { by: playerId })}>
                End game
              </button>
            )}
            {ended && onDone && (
              <button type="button" className="chess-partner__go" autoFocus onClick={onDone}>Done</button>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

/** One side of the table: their face, what they say or are told, their last move and the pieces they took. */
function Player({ player, fen, played, children }) {
  const taken = player.color ? takenBy(fen, player.color) : [];
  return (
    <div className="chess-partner__player">
      <ProfileAvatar id={player.id} name={player.name ?? player.id} size={256} />
      <div className="chess-partner__words">
        {children}
        {(played || taken.length > 0) && (
          <div className="chess-partner__so-far">
            {played && <span className="chess-partner__last">{`Played ${played}`}</span>}
            {taken.length > 0 && (
              <span className="chess-partner__taken" role="img" aria-label={`Took ${taken.length}`}>
                {taken.map((piece, at) => <img key={`${piece}${at}`} src={pieceSource(piece)} alt="" />)}
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
