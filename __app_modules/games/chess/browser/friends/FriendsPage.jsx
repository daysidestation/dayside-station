import { useCallback, useEffect, useRef, useState } from 'react';
import { TextInput } from '@mantine/core';
import { IconChevronLeft } from '@tabler/icons-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import useDocumentTitle from '../../../../../frontend/src/hooks/useDocumentTitle.js';
import { usePianoGamesAccess } from '../../../../../frontend/src/lib/pianoGamesAccess.js';
import { AppChrome, AppThemeProvider, Button } from '../../../../../frontend/src/lib/ui/index.js';
import { isUnderWay } from '../../portable/liveChess.mjs';
import ChessPartner from '../ChessPartner.jsx';
import { useStayTogether } from '../gathering/useStayTogether.js';
import { isAsking, isTurnedAway, offersFor, seatOf } from '../liveChessView.js';
import { GAME_GONE, useHere, useJoinGame } from '../useJoinGame.js';
import { liveChessLogger, useLiveChessGames } from '../useLiveChess.js';
import ShowOnScreen from './ShowOnScreen.jsx';
import WatchedBoard, { SeatPicture } from './WatchedBoard.jsx';
import { useGameInAddress } from './useGameInAddress.js';
import { usePlayer } from './usePlayer.js';
import './FriendsPage.scss';

const LIST = '/chess/friends';
/** How long the list says that a game is gone, in the place of its row. */
const GONE_SHOWN_MS = 30_000;
/** A game under way cannot be joined again, so what would only ask for another try is no longer true of it. */
const refusalOver = (game, refusal) => (isUnderWay(game) && refusal?.retry ? null : refusal);
/**
 * School work comes first for a child who is signed in, as on the tablet. An adult has no school day to finish, and
 * neither has a visitor, whom this is never asked for.
 */
const SCHOOL_FIRST = Object.freeze({ adults: true, recheckMs: 15_000 });
const addressOf = id => `${LIST}/${encodeURIComponent(id)}`;

// The game's own words and buttons are drawn for a light page (ChessPartner.scss), so this page is always light.
const PACK = Object.freeze({
  name: 'chess',
  character: 'A bright table with a wooden board on it. Green marks the one thing to press.',
  defaultColorScheme: 'light',
  // The list of screens opens in this page's own colours.
  localPortals: true,
  primaryColor: 'green',
  fontFamily: "'Roboto Condensed', sans-serif",
  light: Object.freeze({
    accent: '#1d5c4a',
    colors: Object.freeze({ background: '#f4f6f3', surface: '#ffffff', border: '#b9c6bf', textHigh: '#17312a', textMid: '#3f574f' }),
  }),
});

/**
 * Live chess from any browser. `/chess/friends` lists the games, and `/chess/friends/<game id>` plays or watches that
 * one. Nobody has to sign in: whoever is not signed in gives a name and plays as a visitor, once the piano says yes.
 *
 * Pressing Play is the only thing that joins a game here. Opening or reloading its address never does. Somebody who waits at
 * the piano can also be asked to stay together: then the two go on from a game to something else on a page of a gathering.
 */
export default function FriendsPage() {
  useDocumentTitle('Chess');
  const { gameId } = useParams();
  const live = useLiveChessGames();
  const player = usePlayer();
  const joins = useJoinGame(live.act, live.byId, gameId);
  const back = gameId && <Link key="back" className="ds-touch ds-touch--plain" data-density="compact" to={LIST}>
    <IconChevronLeft aria-hidden="true" />All games
  </Link>;
  const state = gameId && live.byId.get(gameId)?.state;
  const show = state && state !== 'ended' && <ShowOnScreen key={gameId} gameId={gameId} />;
  return (
    <AppThemeProvider pack={PACK} forceColorScheme="light">
      <AppChrome app="Chess" width={gameId ? 'fluid' : 'compact'} headerActions={[show, back].filter(Boolean)}>
        {gameId ? <OneGame gameId={gameId} live={live} player={player} joins={joins} /> : <Games live={live} player={player} joins={joins} />}
      </AppChrome>
    </AppThemeProvider>
  );
}

function Games({ live: { games, ready }, player: { signedIn, visitor }, joins }) {
  const navigate = useNavigate();
  // Whoever left the list while the station was answering is not brought back to the game.
  const here = useHere();
  const me = signedIn ?? visitor;
  const together = useStayTogether();
  const access = usePianoGamesAccess(offersFor(games, signedIn?.id).length ? signedIn?.id : null, SCHOOL_FIRST);
  const locked = Boolean(signedIn) && !access.allowed;
  // The offer last pressed, and its place and height in the list. When it turns out to be gone, its row stays there to say so,
  // and the other rows do not move up under the finger.
  const [pressed, setPressed] = useState(null);
  const refusalFor = id => together.refusalFor(id) ?? joins.refusalFor(id);
  const gone = Boolean(pressed && refusalFor(pressed.game.id)?.gone);
  const { clear: clearJoin } = joins, { clear: clearStay } = together;
  const clear = useCallback(() => { clearJoin(); clearStay(); }, [clearJoin, clearStay]);
  useEffect(() => clear, [clear]);
  useEffect(() => {
    if (!gone) return undefined;
    const timer = setTimeout(clear, GONE_SHOWN_MS);
    return () => clearTimeout(timer);
  }, [gone, clear]);
  /** Notes which row was pressed, before anything happens to it. */
  const press = (game, place, event) => { clear(); setPressed({ game, place, height: event.currentTarget.closest('li').offsetHeight }); };
  const play = async game => {
    if (await joins.join(game, me, null, here) && here()) navigate(addressOf(game.id));
  };
  const seated = game => seatOf(game, signedIn?.id) ?? seatOf(game, visitor?.id);
  // An offer is for anybody but the one who made it. A game under way is played by its two players only.
  const rows = [...games.filter(({ id, state }) => state === 'open' && !(gone && id === pressed.game.id)), ...games.filter(isUnderWay)]
    .map(game => ({ game, plays: Boolean(seated(game)) === isUnderWay(game) }));
  if (gone) rows.splice(pressed.place, 0, { game: pressed.game, gone });
  return (
    <div className="chess-friends">
      <h2>Play or watch</h2>
      {!ready && <p role="status">Looking for games</p>}
      {ready && !rows.length && <p role="status">Nobody is waiting. Open Chess with a friend at the piano.</p>}
      {rows.length > 0 && <ul>{rows.map(({ game, plays, gone: isGone }, place) => {
        const { id, host, guest } = game;
        const refusal = seated(game) ? null : refusalOver(game, refusalFor(id));
        // Somebody the page knows joins from here. Anybody else says their name first, on the game's own page.
        const joinsHere = game.state === 'open' && plays && me;
        const reason = joinsHere && (isTurnedAway(game, me.id) ? 'Not this time.' : locked && !access.checking && access.reason);
        if (isGone) return <li key={id} className="is-gone" style={{ minHeight: pressed.height }}><p role="alert">{refusal.text}</p></li>;
        return <li key={id}>
          <span className="chess-friends__faces">{[host, guest].filter(Boolean).map(seat => <SeatPicture key={seat.id} seat={seat} />)}</span>
          <div>
            <span id={`game-${id}`}>{guest ? `${host.name} and ${guest.name}` : `${host.name} is waiting for a player`}</span>
            {refusal ? <p role="alert">{refusal.text}</p> : reason && <p className="chess-friends__lock">{reason}</p>}
          </div>
          {joinsHere
            ? !reason && (!refusal || refusal.retry) && <div className="chess-friends__ways">
              <Button density="compact" aria-describedby={`game-${id}`} disabled={!me.name || joins.joining || together.starting || locked}
                onClick={event => { press(game, place, event); void play(game); }}>Play</Button>
              <Button variant="secondary" density="compact" aria-describedby={`game-${id} stay-together`}
                disabled={!me.name || joins.joining || together.starting || locked} onClick={event => { press(game, place, event); void together.stay(game, me); }}>Stay together</Button>
            </div>
            : <Link className={`ds-touch ds-touch--${plays ? 'primary' : 'secondary'}`} data-density="compact"
              aria-describedby={`game-${id}`} to={addressOf(id)}>{plays ? 'Play' : 'Watch'}</Link>}
        </li>;
      })}</ul>}
      {me && !locked && rows.some(({ game, plays }) => plays && game.state === 'open') && <StayHelp />}
    </div>
  );
}

function OneGame({ gameId, live, player: { signedIn, visitor, visitAs }, joins }) {
  const { game, lost } = useGameInAddress(gameId, live);
  const navigate = useNavigate();
  const together = useStayTogether();
  const here = useHere(gameId);
  // The name question stays up until the station has answered the join it started.
  const [naming, setNaming] = useState(false);
  // Whoever has a seat keeps it, also a visitor when somebody signs in halfway.
  const me = seatOf(game, visitor?.id) ? visitor : signedIn ?? visitor;
  const seated = Boolean(seatOf(game, me?.id));
  const offered = game?.state === 'open' && !seated;
  const access = usePianoGamesAccess(offered && me && !me.visitor ? me.id : null, SCHOOL_FIRST);

  const playAs = async name => {
    if (joins.joining) return;
    setNaming(true);
    await joins.join(game, visitAs(name), null, here);
    setNaming(false);
  };

  // A visitor who was asking hears what became of it: somebody else has the seat, or the station has no such offer now.
  const asked = useRef(false);
  const asking = isAsking(game, me?.id);
  useEffect(() => { if (asking) asked.current = true; }, [asking]);
  if (asking && live.ready && !live.byId.has(gameId)) {
    return <div className="chess-friends"><p role="status">{GAME_GONE}</p></div>;
  }

  const refusal = refusalOver(game, together.refusalFor(gameId) ?? joins.refusalFor(gameId));
  // An offer that ended says itself how. One the station no longer knows is still held here as an offer.
  if (refusal?.gone && game?.state !== 'ended') {
    return <div className="chess-friends"><p role="status">{refusal.text}</p></div>;
  }
  if (offered && (!me || naming)) return <NameQuestion host={game.host.name} waiting={naming || together.starting}
    problem={together.refusalFor(gameId)?.text} onPlay={playAs} onStay={name => together.stay(game, { name, visitor: true })} />;
  if (offered || (seated && game.state !== 'open')) {
    return (
      <div className="chess-friends-table">
        <ChessPartner
          playerId={me.id}
          playerName={me.name}
          visitor={me.visitor}
          secret={me.secret}
          live={{ games: [game], act: live.act }}
          joins={joins}
          canJoin={Boolean(me.name) && (me.visitor || access.allowed)}
          lockedReason={access.reason ?? 'Checking...'}
          // Whoever offered the game sits at the piano. Their guest may be anywhere.
          where={game.host.id === me.id ? null : undefined}
          movesInWords
          onDismiss={() => navigate(LIST)}
        />
      </div>
    );
  }
  return (
    <div className="chess-friends-watch">
      {isUnderWay(game) && !lost && (asked.current
        ? <p role="alert">{`The game has started with ${game.guest.name}. You can watch.`}</p>
        : refusal && <p role="alert">{refusal.text}</p>)}
      <WatchedBoard game={game} lost={lost} />
    </div>
  );
}

const StayHelp = () => <p id="stay-together" className="chess-friends__help">Stay together: you play, and then you can do something else with them.</p>;

function NameQuestion({ host, waiting, problem, onPlay, onStay }) {
  const [name, setName] = useState('');
  const said = name.trim();
  return (
    <form className="chess-friends" onSubmit={event => {
      event.preventDefault();
      if (!said) return;
      liveChessLogger().info('chess.live.visitor-named');
      onPlay(said);
    }}>
      <h2>{`${host} wants to play chess`}</h2>
      <TextInput label="What is your name?" value={name} onChange={event => setName(event.currentTarget.value)}
        size="lg" maxLength={40} autoComplete="given-name" autoFocus data-autofocus />
      {problem && <p role="alert">{problem}</p>}
      <div className="chess-friends__ways">
        <Button type="submit" density="compact" disabled={!said || waiting}>Play</Button>
        <Button variant="secondary" density="compact" aria-describedby="stay-together" disabled={!said || waiting} onClick={() => onStay(said)}>Stay together</Button>
      </div>
      <StayHelp />
    </form>
  );
}
