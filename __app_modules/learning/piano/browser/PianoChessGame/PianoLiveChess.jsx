import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import ProfileAvatar from '../../../../../frontend/src/lib/identity/ProfileAvatar.jsx';
import getLogger from '../../../../../frontend/src/lib/logging/Logger.js';
import { mayEnd, partnerOf, seatOf, useLiveChessGames, useLivePresence } from '../../../../games/chess/browser/live.mjs';
import { GameButton } from '../game-platform/chrome/index.js';
import { isHeld, useBoardIs, useDoorIs, useGatheringGame } from '../PianoKiosk/gatheringGame.js';
import { readKioskDeviceId } from '../PianoKiosk/kioskDeviceIdentity.js';
import MatchGateContext from '../PianoKiosk/modes/Games/MatchGateContext.js';
import { LiveMatch, PianoGameContext } from '../PianoActivity.jsx';
import { PianoChessGame } from './PianoChessGame.jsx';
import './PianoLiveChess.scss';

let cachedLogger;
const logger = () => (cachedLogger ||= getLogger().child({ component: 'piano-chess-live' }));

/**
 * How long the player at the piano may leave their own move untouched (no key,
 * no touch) before this screen stops saying they are here. Past it their seat
 * reads as away and the child on the tablet may end the game.
 */
export const HOST_IDLE_MS = 120_000;

/** The roster id of whoever is at the piano, from a slug or a hydrated profile. */
export function playerIdOf(currentUser) {
  if (typeof currentUser === 'string') return currentUser || null;
  return currentUser?.id || currentUser?.user_id || currentUser?.userId || null;
}

/**
 * Chess with a friend: the piano offers a live game, a child on the tablet joins
 * it from their page, and the server holds the board (owner, 2026-12-15).
 *
 * While nobody has joined this is a waiting card, with a way to play the
 * computer instead: it says `onSocialChange(false)`, and the host opens the
 * ordinary Chess at its own address. The match was already paid for, so that
 * costs no second exercise. A host that gives no `onSocialChange` has no
 * ordinary Chess for this player, and the card does not offer it. Once a game
 * is on, it is the ordinary chess screen (PianoChessGame with `live`): the same
 * board, chords and rails.
 *
 * In a gathering the game belongs to the people in it: leaving this screen leaves it as it is, and the next game they start
 * comes up here when this one is over.
 *
 * It counts toward the match gate, not the ladder, and uses no game time. The
 * server records the day for both players; this screen hands the piano player's
 * receipt to the match gate, the way a saved game against the computer does.
 */
export function PianoLiveChess(props) {
  const { currentUser = null, playerName = null, onDeactivate = null, activeNotes = null, onSocialChange = null } = props;
  const hostId = playerIdOf(currentUser);
  const hostName = playerName || hostId;
  const live = useLiveChessGames({ enabled: Boolean(hostId) });
  const { act, api, byId, merge, ready } = live;
  const deviceId = useMemo(() => readKioskDeviceId(), []);
  const matchGate = useContext(MatchGateContext);
  const [gameId, setGameId] = useState(null);
  const [offerError, setOfferError] = useState(null);

  // The last board seen, kept so a game the server lost (a restart) can be put
  // back from this screen's own copy, and so a result stays on screen after the
  // server forgets an ended game.
  const lastSeenRef = useRef(null);
  const fresh = gameId ? byId.get(gameId) ?? null : null;
  if (fresh) lastSeenRef.current = fresh;
  const game = fresh ?? (lastSeenRef.current?.id === gameId ? lastSeenRef.current : null);

  const offer = useCallback(async () => {
    if (!hostId) return;
    setOfferError(null);
    const answer = await api.offer({ host: { id: hostId, name: hostName }, deviceId });
    if (answer.game) {
      merge(answer.game);
      setGameId(answer.game.id);
      logger().info('chess.live.offer', { gameId: answer.game.id, host: hostId, state: answer.game.state });
    } else {
      setOfferError(answer.error || 'failed');
      logger().warn('chess.live.offer-failed', { host: hostId, error: answer.error });
    }
  }, [api, deviceId, hostId, hostName, merge]);

  useEffect(() => { if (hostId) offer(); }, [hostId, offer]);

  // A game the server no longer has (a restart): an offer is made again, a game
  // being played is put back from this screen's copy. A put-back that fails is
  // tried again on a later read.
  const restoredRef = useRef(null);
  useEffect(() => {
    const seen = lastSeenRef.current;
    if (!ready || !gameId || fresh || !seen || seen.id !== gameId) return;
    if (seen.state === 'open') {
      logger().warn('chess.live.offer-lost', { gameId });
      setGameId(null);
      offer();
      return;
    }
    if (seen.state !== 'playing') return;
    if (restoredRef.current === gameId) return;
    restoredRef.current = gameId;
    const guest = seen.host.id === hostId ? seen.guest : seen.host;
    logger().warn('chess.live.restore', { gameId, plies: seen.moves.length });
    api.offer({
      host: { id: hostId, name: hostName },
      deviceId,
      restore: {
        id: seen.id,
        guest: { id: guest.id, name: guest.name, ...(guest.visitor ? { visitor: true } : {}) },
        guestDeviceId: guest.deviceId ?? null,
        hostColor: seatOf(seen, hostId)?.color ?? 'w',
        moves: seen.moves.map((m) => ({ from: m.from, to: m.to, ...(m.promotion ? { promotion: m.promotion } : {}) })),
      },
    }).then((answer) => {
      if (answer.game) merge(answer.game);
      else globalThis.setTimeout(() => { if (restoredRef.current === gameId) restoredRef.current = null; }, 10_000);
    });
  }, [api, deviceId, fresh, gameId, hostId, hostName, merge, offer, ready]);

  // Present while at the piano: a key or a touch, within the last two minutes,
  // on this player's own move. Waiting on the tablet needs neither.
  const lastInputRef = useRef(Date.now());
  useEffect(() => { if (activeNotes?.size) lastInputRef.current = Date.now(); }, [activeNotes]);
  useEffect(() => {
    const seen = () => { lastInputRef.current = Date.now(); };
    window.addEventListener('pointerdown', seen, true);
    window.addEventListener('keydown', seen, true);
    return () => {
      window.removeEventListener('pointerdown', seen, true);
      window.removeEventListener('keydown', seen, true);
    };
  }, []);
  // A move arriving restarts the clock: idle counts from the later of the last
  // key or touch and the moment the turn became this player's.
  // A pause restarts it too, however long it lasted.
  const plies = game?.moves?.length ?? 0;
  const paused = game?.state === 'paused';
  useEffect(() => { lastInputRef.current = Date.now(); }, [game?.id, plies, paused]);
  const gameRef = useRef(game);
  gameRef.current = game;
  const present = useCallback(() => {
    const current = gameRef.current;
    const mine = current?.state === 'playing' && current.turn === seatOf(current, hostId)?.color;
    return !mine || Date.now() - lastInputRef.current < HOST_IDLE_MS;
  }, [hostId]);
  const active = game?.state === 'open' || game?.state === 'playing';
  useLivePresence({ gameId: game?.id, by: hostId, active, act, present });

  // Leaving this screen leaves the game: an offer is withdrawn, a game in play
  // ends for both (the tablet is told). A gathering keeps its own.
  const leaveRef = useRef(null);
  leaveRef.current = () => {
    const current = gameRef.current;
    if (current && !isHeld(current.id) && (current.state === 'open' || current.state === 'playing')) {
      api.leave(current.id, { by: hostId });
    }
  };
  useEffect(() => () => leaveRef.current?.(), []);

  // The day's record of this game, handed to the match gate once.
  const countedRef = useRef(null);
  useEffect(() => {
    if (game?.state !== 'ended' || countedRef.current === game.id) return;
    const receipt = game.boardGameDay?.[hostId];
    if (!receipt) return;
    countedRef.current = game.id;
    matchGate?.registerCompletion?.(Promise.resolve({ boardGameDay: receipt }));
  }, [game, hostId, matchGate]);

  // The gathering went on to another game. Like any next match it may need its exercise first, unless nobody ever joined
  // the one that is over.
  const nextGameId = useGatheringGame()?.gameId;
  const nextRef = useRef(null);
  useEffect(() => {
    if (!nextGameId || game?.state !== 'ended' || game.id === nextGameId || nextRef.current === nextGameId) return;
    nextRef.current = nextGameId;
    if (game.guest && matchGate) matchGate.requestRematch();
    else { setGameId(null); offer(); }
  }, [game, matchGate, nextGameId, offer]);

  const playComputer = useCallback(() => {
    logger().info('chess.live.play-computer', { gameId: gameRef.current?.id ?? null });
    // The host takes this screen away, and that leaves the game.
    onSocialChange(false);
  }, [onSocialChange]);

  const liveProps = useMemo(() => {
    // A game nobody joined (expired, withdrawn) goes back to the waiting card.
    if (!game || game.state === 'open' || !game.guest || !seatOf(game, hostId)) return null;
    const partner = partnerOf(game, hostId);
    return {
      game,
      partner: partner ? { id: partner.id, name: partner.name, away: Boolean(partner.away) } : null,
      sendMove: (body) => act('move', game.id, { by: hostId, ...body }),
      resign: () => act('resign', game.id, { by: hostId }),
      // The partner has been away long enough that this player may end the game.
      mayEnd: mayEnd(game, hostId),
      end: () => act('end', game.id, { by: hostId }),
      newGame: () => { setGameId(null); offer(); },
    };
  }, [act, game, hostId, offer]);

  useDoorIs('open');
  useBoardIs(liveProps && game.id, game?.state === 'ended');

  if (liveProps) {
    return (
      <LiveMatch.Provider value={game}><PianoGameContext.Provider value="chess-live">
      <PianoChessGame
        {...props}
        key={game.id}
        live={liveProps}
        playerColor={seatOf(game, hostId).color}
      />
      </PianoGameContext.Provider></LiveMatch.Provider>
    );
  }

  return (
    <PianoLiveLobby
      hostId={hostId}
      hostName={hostName}
      game={game}
      offerError={offerError}
      onAskAgain={offer}
      onPlayComputer={onSocialChange ? playComputer : null}
      onLeave={onDeactivate}
    />
  );
}

function PianoLiveLobby({ hostId, hostName, game, offerError, onAskAgain, onPlayComputer, onLeave }) {
  let title;
  let body;
  let askAgain = false;
  if (!hostId) {
    title = 'Who is playing?';
    body = 'Pick your picture first, then come back to play a friend.';
  } else if (offerError) {
    title = "Couldn't offer the game";
    body = onPlayComputer ? 'Try again, or play the computer.' : 'Try again.';
    askAgain = true;
  } else if (game?.state === 'ended') {
    title = 'Nobody joined';
    body = onPlayComputer ? 'Ask again, or play the computer.' : 'You can ask again.';
    askAgain = true;
  } else {
    title = 'Waiting for a friend';
    body = 'Your friend can join on the tablet or in a browser.';
  }
  return (
    <div className="piano-live-chess">
      <section className="piano-live-chess__card" aria-label="Chess with a friend">
        {hostId && <ProfileAvatar id={hostId} name={hostName} size={120} />}
        <h2 className="piano-live-chess__title" role="status">{title}</h2>
        <p className="piano-live-chess__body">{body}</p>
        <div className="piano-live-chess__actions">
          {askAgain && <GameButton variant="primary" onClick={onAskAgain}>Ask again</GameButton>}
          {onPlayComputer && (
            <GameButton variant={askAgain || !hostId ? 'ghost' : 'primary'} onClick={onPlayComputer}>
              Play the computer instead
            </GameButton>
          )}
          {onLeave && <GameButton variant="ghost" onClick={onLeave}>Leave</GameButton>}
        </div>
      </section>
    </div>
  );
}

export default PianoLiveChess;
