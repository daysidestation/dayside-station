import { mountId, useDeviceActivity } from '../../../../__capabilities/screen-host/browser/publishers.mjs';
import { LIVE_CHESS_TOPIC } from '../../../../shared/contracts/games/liveChess.mjs';
import { staysHere } from '../../../../shared/contracts/device-activity/moving.mjs';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ChessBoard from "./ChessBoard.jsx";
import { pieceSource, showPieceFallback } from "./pieceAssets.js";
import ProfileAvatar from '../../../../frontend/src/lib/identity/ProfileAvatar.jsx';
import {
  boardStatusOf, currentGameFor, destinationsFrom, headlineFor, isMyTurn, isTurnedAway, lastMoveOf, mayEnd, moveInWords, offersFor,
  partnerOf, seatOf, takenBy, tapSquare,
} from "./liveChessView.js";
import { LIVE_CHESS_BEAT_MS } from '../portable/liveChess.mjs';
import { liveChessLogger, useLivePresence } from "./useLiveChess.js";
import { useAsking } from "./useAsking.js";
import { useHere, useJoinGame } from "./useJoinGame.js";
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
 *   host page decides, e.g. school first). Otherwise why not, plainly. A visitor
 *   who joins is asking the piano, and may cancel until it answers.
 * - This player's game: the board, by touch (tap a piece, tap where it goes),
 *   and by a game pad or keys (arrows move a cursor, Enter or A taps).
 *
 * `visitor` says the player is from outside the household; `secret` is then their own.
 * `where` and `movesInWords` are PartnerGame's.
 *
 * The server holds the game (`live`, from useLiveChessGames). A move is sent and
 * the board waits for the server's answer; a refused move just leaves the board
 * as the server says it is.
 */
export default function ChessPartner({
  playerId, playerName = null, visitor = false, secret, live, canJoin = true, lockedReason = null, deviceId = null, onBeat = null,
  // A host that lays its page out around the game keeps which finished games
  // were put away; otherwise this component keeps it.
  dismissed: dismissedProp = null, onDismiss = null,
  // A host that can open the next game itself.
  onAgain = null,
  // A host with its own way to join as well shares its useJoinGame, so a refusal shows here too.
  joins = null,
  where, movesInWords,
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
    payload:{gameId:LIVE_CHESS_TOPIC,title:'Chess with a friend',phase:game.state === 'ended' ? 'result' : game.state,...(turn && {turn})},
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
  // So does a pause, which needs no touch however long it lasts.
  const plies = game?.moves?.length ?? 0;
  const paused = game?.state === 'paused';
  useEffect(() => { lastInputRef.current = Date.now(); }, [game?.id, plies, paused]);
  const gameRef = useRef(game);
  gameRef.current = game;
  const present = useCallback(() => (
    !isMyTurn(gameRef.current, playerId) || Date.now() - lastInputRef.current < PARTNER_IDLE_MS
  ), [playerId]);

  useLivePresence({
    gameId: game?.id, by: playerId, active: game?.state === 'playing', act: live?.act, onBeat, present,
  });
  // A paused game sends no presence, and its board stays up: the page window is still in use.
  const onBeatRef = useRef(onBeat);
  onBeatRef.current = onBeat;
  useEffect(() => {
    if (!paused) return undefined;
    const inUse = () => { try { onBeatRef.current?.(); } catch { /* the board stays up without it */ } };
    inUse();
    const timer = setInterval(inUse, LIVE_CHESS_BEAT_MS);
    return () => clearInterval(timer);
  }, [paused]);

  const ownJoins = useJoinGame(live?.act, live?.byId);
  const { join, refusalFor } = joins ?? ownJoins;
  const offer = offers[0];
  // The game a visitor asked for stays the same one when it starts, so their request is not taken back then.
  const { asking, ranOut, cancel } = useAsking({ game: game ?? offer, playerId, secret, act: live?.act });
  const here = useHere((game ?? offer)?.id);

  if (game) {
    return (
      <PartnerGame
        game={game}
        playerId={playerId}
        act={live.act}
        onDone={() => dismiss(game.id)}
        onAgain={onAgain}
        Place={PartnerPlace}
        where={where}
        movesInWords={movesInWords}
      />
    );
  }
  if (!offer) return null;
  const host = offer.host.name;
  if (asking || isTurnedAway(offer, playerId)) {
    return (
      <section className="chess-partner chess-partner--offer" aria-label="Chess">
        <ProfileAvatar id={offer.host.id} name={host} size={96} />
        <div className="chess-partner__offer-text">
          <p className="chess-partner__headline" role="status">{asking ? `Asking ${host}` : 'Not this time'}</p>
          <p className="chess-partner__note">
            {asking ? `${host} says yes or no at the piano.` : 'Maybe another day. You can still watch.'}
          </p>
        </div>
        {asking && <button type="button" className="chess-partner__quiet" onClick={cancel}>Cancel</button>}
      </section>
    );
  }
  const refusal = refusalFor(offer.id);
  return (
    <section className="chess-partner chess-partner--offer" aria-label="Chess">
      <ProfileAvatar id={offer.host.id} name={host} size={96} />
      <div className="chess-partner__offer-text">
        <p className="chess-partner__headline" role="status">{`${host} wants to play chess`}</p>
        <p className="chess-partner__note">
          {refusal?.text || (ranOut && 'Your request ran out. You can ask again.') || (canJoin ? 'At the piano, against you.' : (lockedReason || 'Not right now.'))}
        </p>
      </div>
      {canJoin && (!refusal || refusal.retry) && (
        <button
          type="button"
          className="chess-partner__join"
          // A game pad's A (or Enter) presses the focused button.
          autoFocus
          onClick={() => join(offer, { id: playerId, name: playerName || playerId, secret, ...(visitor && { visitor }) }, deviceId, here)}
        >
          {refusal ? 'Try again' : ranOut ? 'Ask again' : 'Join'}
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
 * @param {string|null} [where] where the partner is, or null when that is not known
 * @param {boolean} [movesInWords] the last move reads "Moved a knight to f6" and not "Played Nf6"
 * @param {Function} [onDone] puts a finished game away
 * @param {Function} [onAgain] starts another game after a finished one
 * @param {Function} [Place] what surrounds the partner's card
 */
export function PartnerGame({ game, playerId, act, onDone, onAgain = null, keys = true, where = 'At the piano', movesInWords = false, Place = JustThePartner }) {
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
  const resignable = game.state === 'playing';
  // A pause takes the question away, and the game goes on without it.
  useEffect(() => { if (!resignable) setConfirmResign(false); }, [resignable]);
  const endable = mayEnd(game, playerId);
  const played = (id) => {
    const move = game.moves.filter((each) => each.by === id).at(-1);
    return move && (movesInWords ? moveInWords(move).replace(/^./, (first) => first.toUpperCase()) : `Played ${move.san}`);
  };

  return (
    <section className="chess-partner chess-partner--game" aria-label="Chess">
      <div className="chess-partner__table">
        <div className="chess-partner__half chess-partner__half--partner" data-turn={(game.state === 'playing' && !myTurn) || undefined}>
          <Place partnerId={partner?.id}>{partner && (
            <Player player={partner} fen={game.fen} played={played(partner.id)}>
              <p className="chess-partner__headline">{partner.name}</p>
              <p className="chess-partner__note">
                {partner.away && !ended ? 'Stepped away' : [where, COLOR_NAMES[partner.color]].filter(Boolean).join(', ')}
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
            {resignable && !confirmResign && (
              <button type="button" className="chess-partner__quiet" onClick={() => setConfirmResign(true)}>Resign</button>
            )}
            {resignable && confirmResign && (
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
            {ended && onAgain && (
              <button type="button" className="chess-partner__go" autoFocus onClick={onAgain}>Play again</button>
            )}
            {ended && onDone && (
              <button type="button" className={onAgain ? 'chess-partner__quiet' : 'chess-partner__go'} autoFocus={!onAgain} onClick={onDone}>Done</button>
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
      {/* A visitor has no picture of their own to ask for. */}
      <ProfileAvatar id={player.visitor ? null : player.id} name={player.name ?? player.id} size={256} />
      <div className="chess-partner__words">
        {children}
        {(played || taken.length > 0) && (
          <div className="chess-partner__so-far">
            {played && <span className="chess-partner__last">{played}</span>}
            {taken.length > 0 && (
              <span className="chess-partner__taken" role="img" aria-label={`Took ${taken.length}`}>
                {taken.map((piece, at) => <img key={`${piece}${at}`} src={pieceSource(piece)} onError={({ currentTarget }) => showPieceFallback(currentTarget, piece)} alt="" />)}
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
