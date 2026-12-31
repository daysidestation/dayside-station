import { useEffect, useRef, useState } from 'react';
import { TextInput } from '@mantine/core';
import { IconChevronLeft } from '@tabler/icons-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import useDocumentTitle from '../../../../../frontend/src/hooks/useDocumentTitle.js';
import { AppChrome, AppThemeProvider, Button } from '../../../../../frontend/src/lib/ui/index.js';
import ChessPartner from '../ChessPartner.jsx';
import { seatOf } from '../liveChessView.js';
import { useJoinGame } from '../useJoinGame.js';
import { liveChessLogger, useLiveChessGames } from '../useLiveChess.js';
import WatchedBoard, { SeatPicture } from './WatchedBoard.jsx';
import { useGameInAddress } from './useGameInAddress.js';
import { usePlayer } from './usePlayer.js';
import './FriendsPage.scss';

const LIST = '/chess/friends';
const addressOf = id => `${LIST}/${encodeURIComponent(id)}`;

// The game's own words and buttons are drawn for a light page (ChessPartner.scss), so this page is always light.
const PACK = Object.freeze({
  name: 'chess',
  character: 'A bright table with a wooden board on it. Green marks the one thing to press.',
  defaultColorScheme: 'light',
  primaryColor: 'green',
  fontFamily: "'Roboto Condensed', sans-serif",
  light: Object.freeze({
    accent: '#1d5c4a',
    colors: Object.freeze({ background: '#f4f6f3', surface: '#ffffff', border: '#b9c6bf', textHigh: '#17312a', textMid: '#3f574f' }),
  }),
});

/**
 * Live chess from any browser. `/chess/friends` lists the games, and `/chess/friends/<game id>` plays or watches that
 * one. Nobody has to sign in: whoever is not signed in gives a name and plays as a visitor.
 *
 * Pressing Play is the only thing that joins a game. Opening or reloading its address never does.
 */
export default function FriendsPage() {
  useDocumentTitle('Chess');
  const { gameId } = useParams();
  const live = useLiveChessGames();
  const player = usePlayer();
  const joins = useJoinGame(live.act);
  const back = gameId && <Link key="back" className="ds-touch ds-touch--plain" data-density="compact" to={LIST}>
    <IconChevronLeft aria-hidden="true" />All games
  </Link>;
  return (
    <AppThemeProvider pack={PACK} forceColorScheme="light">
      <AppChrome app="Chess" width={gameId ? 'fluid' : 'compact'} headerActions={back || undefined}>
        {gameId ? <OneGame gameId={gameId} live={live} player={player} joins={joins} /> : <Games live={live} player={player} joins={joins} />}
      </AppChrome>
    </AppThemeProvider>
  );
}

function Games({ live: { games, ready }, player: { signedIn, visitor }, joins }) {
  const navigate = useNavigate();
  // Whoever left the list while the station was answering is not brought back to the game.
  const open = useRef(false);
  useEffect(() => {
    open.current = true;
    return () => { open.current = false; };
  }, []);
  const me = signedIn ?? visitor;
  const play = async game => {
    if (await joins.join(game, me) && open.current) navigate(addressOf(game.id));
  };
  const seated = game => seatOf(game, signedIn?.id) ?? seatOf(game, visitor?.id);
  // An offer is for anybody but the one who made it. A game under way is played by its two players only.
  const rows = ['open', 'playing'].flatMap(state => games.filter(game => game.state === state))
    .map(game => ({ game, plays: Boolean(seated(game)) === (game.state === 'playing') }));
  return (
    <div className="chess-friends">
      <h2>Play or watch</h2>
      {!ready && <p role="status">Looking for games</p>}
      {ready && !rows.length && <p role="status">Nobody is waiting. Open Chess with a friend at the piano.</p>}
      {rows.length > 0 && <ul>{rows.map(({ game, plays }) => {
        const { id, host, guest } = game;
        const refusal = seated(game) ? null : joins.refusalFor(id);
        // Somebody the page knows joins from here. Anybody else says their name first, on the game's own page.
        const joinsHere = game.state === 'open' && plays && me;
        return <li key={id}>
          <span className="chess-friends__faces">{[host, guest].filter(Boolean).map(seat => <SeatPicture key={seat.id} seat={seat} />)}</span>
          <div>
            <span id={`game-${id}`}>{guest ? `${host.name} and ${guest.name}` : `${host.name} is waiting for a player`}</span>
            {refusal && <p role="alert">{refusal.text}</p>}
          </div>
          {joinsHere
            ? (!refusal || refusal.retry) && <Button density="compact" aria-describedby={`game-${id}`}
              disabled={!me.name || joins.joining} onClick={() => play(game)}>Play</Button>
            : <Link className={`ds-touch ds-touch--${plays ? 'primary' : 'secondary'}`} data-density="compact"
              aria-describedby={`game-${id}`} to={addressOf(id)}>{plays ? 'Play' : 'Watch'}</Link>}
        </li>;
      })}</ul>}
    </div>
  );
}

function OneGame({ gameId, live, player: { signedIn, visitor, visitAs }, joins }) {
  const { game, lost } = useGameInAddress(gameId, live);
  const navigate = useNavigate();
  // The name question stays up until the station has answered the join it started.
  const [naming, setNaming] = useState(false);
  // Whoever has a seat keeps it, also a visitor when somebody signs in halfway.
  const me = seatOf(game, visitor?.id) ? visitor : signedIn ?? visitor;
  const seated = Boolean(seatOf(game, me?.id));
  const offered = game?.state === 'open' && !seated;

  const playAs = async name => {
    if (joins.joining) return;
    setNaming(true);
    await joins.join(game, visitAs(name));
    setNaming(false);
  };

  if (offered && (!me || naming)) return <NameQuestion host={game.host.name} waiting={naming} onPlay={playAs} />;
  if (offered || (seated && game.state !== 'open')) {
    return (
      <div className="chess-friends-table">
        <ChessPartner
          playerId={me.id}
          playerName={me.name}
          visitor={me.visitor}
          live={{ games: [game], act: live.act }}
          joins={joins}
          canJoin={Boolean(me.name)}
          lockedReason="Checking..."
          onDismiss={() => navigate(LIST)}
        />
      </div>
    );
  }
  const refusal = game?.state === 'playing' && !lost ? joins.refusalFor(gameId) : null;
  return (
    <div className="chess-friends-watch">
      {refusal && <p role="alert">{refusal.text}</p>}
      <WatchedBoard game={game} lost={lost} />
    </div>
  );
}

function NameQuestion({ host, waiting, onPlay }) {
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
      <Button type="submit" density="compact" disabled={!said || waiting}>Play</Button>
    </form>
  );
}
