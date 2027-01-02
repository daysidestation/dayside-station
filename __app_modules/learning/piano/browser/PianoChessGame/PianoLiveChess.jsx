import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import ProfileAvatar from '../../../../../frontend/src/lib/identity/ProfileAvatar.jsx';
import { mintToken } from '../../../../../frontend/src/lib/deviceIdentity.js';
import getLogger from '../../../../../frontend/src/lib/logging/Logger.js';
import {
  createInvitationsApi, getHouseScreen, mayEnd, partnerOf, screenInWords, seatOf, setHandoff, takeHandoff, useLiveChessGames,
  useLivePresence, useScreenInvitations,
} from '../../../../games/chess/browser/live.mjs';
import { GameButton } from '../game-platform/chrome/index.js';
import { readKioskDeviceId } from '../PianoKiosk/kioskDeviceIdentity.js';
import MatchGateContext from '../PianoKiosk/modes/Games/MatchGateContext.js';
import { LiveMatch, PianoGameContext } from '../PianoActivity.jsx';
import { PianoChessGame } from './PianoChessGame.jsx';
import ChessChoices from './ChessChoices.jsx';
import './PianoLiveChess.scss';

let cachedLogger;
const logger = () => (cachedLogger ||= getLogger().child({ component: 'piano-chess-live' }));

/**
 * How long the player at the piano may leave their own move untouched (no key,
 * no touch) before this screen stops saying they are here. Past it their seat
 * reads as away and the child on the tablet may end the game.
 */
export const HOST_IDLE_MS = 120_000;

/** A visitor's card takes no answer this soon after it appears: that tap was meant for what was there before. */
export const ANSWER_AFTER_MS = 700;

const KEY_AT = 'piano-chess-live:key';
let lastKey = null;
/** The screen that offered last, and for whom. One that has gone takes its offer back, unless the same player is back. */
let lastOfferer = null;

/** The pauses between tries to hand a game back. The last one repeats. */
const HAND_BACK_PAUSES_MS = [2_000, 4_000, 8_000, 16_000, 30_000];
/**
 * The server will never take this game back. Not so for a player it calls a visitor while this screen knows them as one
 * of the household: that is how it answers while it cannot read who lives here.
 */
const neverTaken = (error, guest) => error === 'invalid_restore' || (error === 'approval_required' && Boolean(guest.visitor));
/**
 * This piano's secret for the game this player offers. The station lets a visitor in only on an answer that has it, and
 * only with it takes a visitor's game back after a restart. It is kept until that offer or game is over, also while the
 * app starts again.
 */
function keyFor(hostId) {
  try { lastKey = JSON.parse(localStorage.getItem(KEY_AT)) ?? lastKey; } catch { /* the one this page holds */ }
  if (lastKey?.hostId !== hostId) lastKey = { hostId, key: `${mintToken()}${mintToken()}` };
  try { localStorage.setItem(KEY_AT, JSON.stringify(lastKey)); } catch { /* it then lasts until a reload */ }
  return lastKey.key;
}

function forgetKey(key) {
  if (!lastKey || lastKey.key !== key) return;
  lastKey = null;
  try { localStorage.removeItem(KEY_AT); } catch { /* nothing was kept */ }
}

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
 * ordinary Chess for this player, and the card does not offer it. A visitor who
 * wants to join is asked about here, one at a time, and the game starts on Yes.
 * Once a game
 * is on, it is the ordinary chess screen (PianoChessGame with `live`): the same
 * board, chords and rails.
 *
 * It counts toward the match gate, not the ladder, and uses no game time. The
 * server records the day for both players; this screen hands the piano player's
 * receipt to the match gate, the way a saved game against the computer does.
 */
export function PianoLiveChess(props) {
  const { currentUser = null, playerName = null, onDeactivate = null, activeNotes = null, onSocialChange = null, houseScreen = null } = props;
  const hostId = playerIdOf(currentUser);
  const hostName = playerName || hostId;
  const live = useLiveChessGames({ enabled: Boolean(hostId) });
  const { act, api, byId, merge, ready } = live;
  const deviceId = useMemo(() => readKioskDeviceId(), []);
  const matchGate = useContext(MatchGateContext);
  // What the lobby, or an invitation this screen accepted, says about how this game starts (see invitations/handoff.js).
  const handoff = useMemo(() => takeHandoff(), []);
  const joinId = handoff?.mode === 'join' ? handoff.gameId : null;
  // The other screen of this game: the one invited from here, or the one that invited this screen.
  const peerRef = useRef(handoff?.mode === 'invite' ? handoff.toScreen : handoff?.mode === 'join' ? handoff.fromScreen : null);
  const screenId = houseScreen ?? getHouseScreen();
  const invitationApi = useMemo(() => createInvitationsApi(), []);
  const [gameId, setGameId] = useState(joinId);
  const [offerError, setOfferError] = useState(null);
  const [inviteError, setInviteError] = useState(null);

  // The last board seen, kept so a game the server lost (a restart) can be put
  // back from this screen's own copy, and so a result stays on screen after the
  // server forgets an ended game.
  const lastSeenRef = useRef(null);
  const fresh = gameId ? byId.get(gameId) ?? null : null;
  if (fresh) lastSeenRef.current = fresh;
  const game = fresh ?? (lastSeenRef.current?.id === gameId ? lastSeenRef.current : null);

  // The key of the offer or game on this screen.
  const keyRef = useRef(null);
  // Whose screen this is, and null once it has gone.
  const hereRef = useRef(null);
  useEffect(() => {
    hereRef.current = hostId;
    return () => { hereRef.current = null; };
  }, [hostId]);
  /** The answer to what was asked for `hostId` came too late: nobody is here to play that game. */
  const leftBehind = useCallback((answer) => {
    if (hereRef.current === hostId) return false;
    const back = lastOfferer?.screen !== keyRef && lastOfferer?.hostId === hostId;
    if (!back && answer.game && !answer.error) api.leave(answer.game.id, { by: hostId });
    return true;
  }, [api, hostId]);
  const offer = useCallback(async (rematch, inviteTo = peerRef.current) => {
    if (!hostId) return;
    setOfferError(null);
    setInviteError(null);
    const key = keyFor(hostId);
    keyRef.current = key;
    lastOfferer = { screen: keyRef, hostId };
    const answer = await api.offer({ host: { id: hostId, name: hostName }, deviceId, key, ...(rematch && { rematch }) });
    if (leftBehind(answer)) {
      if (lastOfferer.screen === keyRef && answer.game && !answer.error) forgetKey(key);
      return;
    }
    if (answer.game && !answer.error) {
      merge(answer.game);
      setGameId(answer.game.id);
      logger().info('chess.live.offer', { gameId: answer.game.id, host: hostId, state: answer.game.state });
      if (inviteTo && screenId && answer.game.state === 'open') {
        // The other screen is asked to play the game just offered. It has the front of its screen at once.
        const sent = await invitationApi.invite({ title: 'chess', from: screenId, to: inviteTo.id, player: { id: hostId, name: hostName }, gameId: answer.game.id });
        logger().info('chess.live.invite', { gameId: answer.game.id, to: inviteTo.id, error: sent.error ?? null, crossed: Boolean(sent.crossed) });
        if (sent.crossed) {
          // That screen had just asked this one: both are in the one game it offered.
          setGameId(sent.invitation.gameId);
          const theirs = await api.get(sent.invitation.gameId);
          if (theirs.game) merge(theirs.game);
        } else if (sent.error) {
          setInviteError({ code: sent.error, message: sent.message, screen: inviteTo });
        }
      }
    } else {
      setOfferError(answer.error || 'failed');
      logger().warn('chess.live.offer-failed', { host: hostId, error: answer.error });
    }
  }, [api, deviceId, hostId, hostName, invitationApi, leftBehind, merge, screenId]);

  // The exercise between two games takes this screen away, so its host keeps which game New game was pressed after.
  const rematchRef = matchGate?.rematch;
  useEffect(() => {
    // The other seat of a game somebody offered is not offered by this screen.
    if (!hostId || joinId) return;
    const next = rematchRef?.current;
    if (rematchRef) rematchRef.current = null;
    if (next?.hostId === hostId && next.peer) peerRef.current = next.peer;
    offer(next?.hostId === hostId ? { id: next.id, key: next.key } : undefined);
  }, [hostId, joinId, offer, rematchRef]);

  // A game accepted from an invitation is read from the station at once.
  useEffect(() => {
    if (!joinId) return;
    api.get(joinId).then((answer) => { if (answer.game) merge(answer.game); });
  }, [api, joinId, merge]);

  // A game the server no longer has (a restart): an offer is made again, a game
  // being played is put back from this screen's copy, and tried again until the
  // server has it or will never take it.
  const lost = ready && !fresh;
  useEffect(() => {
    const seen = lastSeenRef.current;
    if (!lost || !gameId || !seen || seen.id !== gameId) return undefined;
    // The other seat is handed back by the screen that offered the game.
    if (seen.host.id !== hostId) return undefined;
    if (seen.state === 'open') {
      logger().warn('chess.live.offer-lost', { gameId });
      setGameId(null);
      offer();
      return undefined;
    }
    if (seen.state !== 'playing') return undefined;
    const guest = seen.host.id === hostId ? seen.guest : seen.host;
    logger().warn('chess.live.restore', { gameId, plies: seen.moves.length });
    const body = {
      host: { id: hostId, name: hostName },
      deviceId,
      key: keyRef.current,
      restore: {
        id: seen.id,
        guest: { id: guest.id, name: guest.name, ...(guest.visitor ? { visitor: true } : {}) },
        guestDeviceId: guest.deviceId ?? null,
        hostColor: seatOf(seen, hostId)?.color ?? 'w',
        moves: seen.moves.map((m) => ({ from: m.from, to: m.to, ...(m.promotion ? { promotion: m.promotion } : {}) })),
      },
    };
    let timer = null;
    let over = false;
    const handBack = async (tries) => {
      const answer = await api.offer(body);
      if (leftBehind(answer) || over) return;
      if (answer.game) { merge(answer.game); return; }
      const stops = neverTaken(answer.error, guest);
      logger().warn('chess.live.restore-failed', { gameId, error: answer.error, tries, stops });
      if (!stops) timer = setTimeout(handBack, HAND_BACK_PAUSES_MS[Math.min(tries, HAND_BACK_PAUSES_MS.length) - 1], tries + 1);
    };
    handBack(1);
    return () => { over = true; clearTimeout(timer); };
  }, [api, deviceId, gameId, hostId, hostName, leftBehind, lost, merge, offer]);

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
  const plies = game?.moves?.length ?? 0;
  useEffect(() => { lastInputRef.current = Date.now(); }, [game?.id, plies]);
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
  // ends for both (the tablet is told).
  // So does another player taking this screen over.
  useEffect(() => () => {
    const current = gameRef.current;
    if (current && (current.state === 'open' || current.state === 'playing')) {
      api.leave(current.id, { by: hostId });
      forgetKey(keyRef.current);
    }
  }, [api, hostId]);

  useEffect(() => { if (game?.state === 'ended') forgetKey(keyRef.current); }, [game?.state]);

  // The day's record of this game, handed to the match gate once.
  const countedRef = useRef(null);
  useEffect(() => {
    if (game?.state !== 'ended' || countedRef.current === game.id) return;
    const receipt = game.boardGameDay?.[hostId];
    if (!receipt) return;
    countedRef.current = game.id;
    matchGate?.registerCompletion?.(Promise.resolve({ boardGameDay: receipt }));
  }, [game, hostId, matchGate]);

  // The invitation this screen sent for this game, as the station last said.
  const invitations = useScreenInvitations({
    screenId, player: hostId ? { id: hostId, name: hostName } : null, enabled: Boolean(peerRef.current && screenId && hostId),
  });
  const outgoing = invitations.view.outgoing?.gameId && invitations.view.outgoing.gameId === game?.id ? invitations.view.outgoing : null;
  const peer = peerRef.current ? invitations.view.screens.find((screen) => screen.id === peerRef.current.id) ?? null : null;
  // Accepted: the game is on, and this screen reads it now rather than at its next look.
  const acceptedNow = outgoing?.state === 'accepted' && game?.state === 'open';
  useEffect(() => {
    if (!acceptedNow) return;
    api.get(game.id).then((answer) => { if (answer.game) merge(answer.game); });
  }, [acceptedNow, api, game?.id, merge]);

  const cancelInvitation = useCallback(async () => {
    const pending = invitations.view.outgoing;
    if (pending?.state === 'pending' && screenId) await invitationApi.cancel(pending.id, { screenId });
  }, [invitationApi, invitations.view.outgoing, screenId]);

  const playComputer = useCallback(async () => {
    logger().info('chess.live.play-computer', { gameId: gameRef.current?.id ?? null });
    await cancelInvitation();
    // The lobby is not asked again: the computer was the choice.
    setHandoff({ mode: 'computer' });
    // The host takes this screen away, and that leaves the game.
    onSocialChange(false);
  }, [cancelInvitation, onSocialChange]);

  /** Back to the lobby: the invitation is withdrawn and the open game with it. */
  const backToLobby = useCallback(async () => {
    await cancelInvitation();
    if (onSocialChange) onSocialChange(false);
    else onDeactivate?.();
  }, [cancelInvitation, onDeactivate, onSocialChange]);

  /** Ask the same screen again, with a new offer. */
  const askAgain = useCallback(async () => {
    const last = gameRef.current;
    await cancelInvitation();
    if (last && last.state === 'open') await api.leave(last.id, { by: hostId });
    setGameId(null);
    lastSeenRef.current = null;
    offer(undefined, peerRef.current);
  }, [api, cancelInvitation, hostId, offer]);

  const answer = useCallback((visitor, yes) => {
    logger().info('chess.live.answer', { gameId: gameRef.current?.id, visitor: visitor.id, yes });
    return act('answer', gameRef.current?.id, { key: keyRef.current, visitor: visitor.id, yes });
  }, [act]);

  // New game, where an exercise comes first.
  const gateHere = useMemo(() => matchGate && {
    ...matchGate,
    requestRematch: () => {
      const last = gameRef.current;
      if (rematchRef && last?.state === 'ended') rematchRef.current = { hostId, id: last.id, key: keyRef.current, peer: peerRef.current };
      matchGate.requestRematch();
    },
  }, [hostId, matchGate, rematchRef]);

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
      newGame: () => {
        const rematch = { id: game.id, key: keyRef.current };
        if (game.state === 'ended') forgetKey(keyRef.current);
        setGameId(null);
        // Play again is the same invitation, to the same screen.
        offer(rematch, peerRef.current);
      },
    };
  }, [act, game, hostId, offer]);

  if (liveProps) {
    return (
      <MatchGateContext.Provider value={gateHere}><LiveMatch.Provider value={game}><PianoGameContext.Provider value="chess-live">
      <PianoChessGame
        {...props}
        key={game.id}
        live={liveProps}
        playerColor={seatOf(game, hostId).color}
      />
      </PianoGameContext.Provider></LiveMatch.Provider></MatchGateContext.Provider>
    );
  }

  const [visitor, ...others] = game?.state === 'open' ? game.asking ?? [] : [];
  if (visitor && !offerError) {
    return <VisitorAsks key={visitor.id} visitor={visitor} others={others.length} onAnswer={answer} onLeave={onDeactivate} />;
  }

  // Asked another screen of the house: the waiting card says where that stands.
  if (peerRef.current && hostId && !offerError) {
    return (
      <ChessChoices
        label="Chess with a person"
        avatar={{ id: hostId, name: hostName }}
        activeNotes={activeNotes}
        {...invitationCard({ peer: peerRef.current, peerScreen: peer, outgoing, inviteError, game, playing: false })}
        choices={invitationChoices({ outgoing, inviteError, askAgain, backToLobby, playComputer: onSocialChange ? playComputer : null, cancel: backToLobby })}
      />
    );
  }

  // The other seat of a game accepted from an invitation, before the station has said how it stands.
  if (joinId && hostId && !offerError) {
    const gone = game?.state === 'ended';
    return (
      <ChessChoices
        label="Chess with a person"
        avatar={{ id: hostId, name: hostName }}
        activeNotes={activeNotes}
        title={gone ? 'That game is over' : 'Joining the game'}
        body={gone ? 'The other player left before it began.' : null}
        choices={[{ id: 'leave', label: 'Done', primary: true, onChoose: () => onDeactivate?.() }]}
      />
    );
  }

  return (
    <PianoLiveLobby
      hostId={hostId}
      hostName={hostName}
      game={game}
      offerError={offerError}
      onAskAgain={() => offer()}
      onPlayComputer={onSocialChange ? playComputer : null}
      onLeave={onDeactivate}
    />
  );
}

/** What the waiting card says, for where the invitation stands. */
function invitationCard({ peer, peerScreen, outgoing, inviteError }) {
  const where = screenInWords(peer);
  if (inviteError) {
    return { title: inviteError.message || `Could not ask ${where}`, body: 'Ask again, or play the computer.' };
  }
  if (outgoing?.state === 'declined') {
    return {
      title: outgoing.reason ? `${capital(where)} can't play right now` : 'Not this time',
      body: outgoing.reason ? `${outgoing.reason}.` : `${capital(where)} said not now.`,
    };
  }
  if (outgoing?.state === 'expired') return { title: `${capital(where)} didn't answer`, body: 'Ask again, or play the computer.' };
  if (outgoing?.state === 'cancelled' || outgoing?.state === 'replaced' || outgoing?.state === 'gone') return { title: 'The invitation was withdrawn', body: null };
  if (outgoing?.state === 'accepted') return { title: `${capital(where)} is in`, body: 'Starting the game.' };
  const who = peerScreen?.player?.name;
  return {
    title: `Waiting for ${where}`,
    body: who ? `${who} has been asked. They have two minutes to answer.` : 'Somebody there has two minutes to answer.',
    status: peerScreen && !peerScreen.available ? peerScreen.reason : null,
  };
}

const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);

/** The keys on the waiting card. Cancel while it waits; another try, or the computer, once it has not worked. */
function invitationChoices({ outgoing, inviteError, askAgain, backToLobby, playComputer }) {
  const over = Boolean(inviteError) || ['declined', 'expired', 'cancelled', 'replaced', 'gone'].includes(outgoing?.state);
  if (outgoing?.state === 'accepted') return [];
  const computer = playComputer ? [{ id: 'computer', label: 'Play the computer', primary: !over, onChoose: playComputer }] : [];
  if (over) {
    return [{ id: 'again', label: 'Ask again', primary: true, onChoose: askAgain }, ...computer, { id: 'lobby', label: 'Back to the lobby', onChoose: backToLobby }];
  }
  return [{ id: 'cancel', label: 'Cancel', onChoose: backToLobby }, ...computer];
}

/** Somebody from outside the household wants to play. They are in once the one at the piano says yes. */
function VisitorAsks({ visitor, others, onAnswer, onLeave }) {
  const shownAt = useRef(Date.now());
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  const say = async (yes) => {
    if (sending || Date.now() - shownAt.current < ANSWER_AFTER_MS) return;
    setSending(true);
    const { status } = await onAnswer(visitor, yes);
    setFailed(!status || status >= 500);
    setSending(false);
  };
  return (
    <div className="piano-live-chess">
      <section className="piano-live-chess__card" aria-label="Chess with a friend">
        <ProfileAvatar id={null} name={visitor.name} size={120} />
        <h2 className="piano-live-chess__title" role="status">{`${visitor.name} wants to play`}</h2>
        {failed
          ? <p className="piano-live-chess__body" role="alert">That didn&apos;t get through. Try again.</p>
          : <p className="piano-live-chess__body">Say yes if you know them.</p>}
        <div className="piano-live-chess__answers">
          <GameButton variant="primary" disabled={sending} onClick={() => say(true)}>Yes</GameButton>
          <GameButton disabled={sending} onClick={() => say(false)}>No</GameButton>
        </div>
        {others > 0 && <p className="piano-live-chess__body">{`${others} more ${others === 1 ? 'is' : 'are'} asking.`}</p>}
        {onLeave && <div className="piano-live-chess__actions"><GameButton variant="ghost" onClick={onLeave}>Leave</GameButton></div>}
      </section>
    </div>
  );
}

function PianoLiveLobby({ hostId, hostName, game, offerError, onAskAgain, onPlayComputer, onLeave }) {
  let title;
  let body;
  let askAgain = false;
  if (!hostId) {
    title = 'Who is playing?';
    body = 'Pick your picture first, then come back to play a friend.';
  } else if (offerError === 'open_elsewhere') {
    title = 'Your game is open on another screen';
    body = 'Close it there, or try again in half a minute.';
    askAgain = true;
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
