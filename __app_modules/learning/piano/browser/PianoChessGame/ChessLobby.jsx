import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { setHandoff, useTogether } from '../../../../games/together/browser/together.mjs';
import ChessChoices from './ChessChoices.jsx';

/** How often the lobby reads who can be invited. */
const LOBBY_POLL_MS = 1_000;

const inWords = (name) => `the ${String(name ?? 'other screen').toLowerCase()}`;
const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);
/** Somebody is at the piano, or the screen's guest is: the station starts the game either way. */
const senderOf = (player) => (player?.id ? { id: player.id, name: player.name ?? player.id, guest: false } : { id: null, name: '', guest: true });

/** How an invitation that did not start a game is told to the one who sent it. */
function endedCard(out) {
  const where = inWords(out.to.screenName);
  if (out.state === 'declined') return { title: 'Not this time', body: `${capital(where)} said not now.` };
  if (out.state === 'blocked') return { title: `${capital(where)} can't play right now`, body: out.reason ? `${out.reason}.` : null };
  if (out.state === 'expired') return { title: `${capital(where)} didn't answer`, body: 'Ask again, or play the computer.' };
  return { title: 'The invitation was withdrawn', body: null };
}

/**
 * The one place in Chess where the opponent is chosen: another screen of the house, or the computer. Starting Chess
 * opens it; choosing the computer opens the game exactly as it always was.
 *
 * Each other screen is listed by name. One that is off is listed too, and choosing it says so. Inviting one asks it over
 * the together routes, and this screen waits here: when the invitation is answered Play, the station has started the game
 * and `onPerson()` opens it. After the screens comes "Let a visitor join" (`onVisitor()`): the visitor offer of the one
 * live chess game, for somebody who is not in the house. Someone already waiting for this screen never needs the lobby: their invitation takes the front.
 */
export default function ChessLobby({ screenId, player, activeNotes, onComputer, onPerson, onVisitor = null }) {
  const { api, out, refresh } = useTogether({ screenId });
  const [lobby, setLobby] = useState(null);
  const [said, setSaid] = useState(null);
  const [sent, setSent] = useState(null);
  const opened = useRef(null);

  useEffect(() => {
    let live = true;
    const read = async () => {
      const answer = await api.lobby({ title: 'chess', screenId });
      if (live) setLobby(answer.error ? null : answer.lobby);
    };
    read();
    const timer = setInterval(read, LOBBY_POLL_MS);
    return () => { live = false; clearInterval(timer); };
  }, [api, screenId]);

  const mine = sent && out?.id === sent.id ? out : null;
  // The game is on: open it, once per invitation.
  useEffect(() => {
    if (mine?.state !== 'accepted' || !mine.gameId || opened.current === mine.id) return;
    opened.current = mine.id;
    setHandoff({ mode: 'join', gameId: mine.gameId, peer: { id: mine.to.screenId, name: mine.to.screenName } });
    onPerson();
  }, [mine, onPerson]);

  const invite = useCallback(async (other) => {
    setSaid(null);
    const answer = await api.invite({ title: 'chess', from: { screenId, player: senderOf(player) }, to: other.screenId });
    if (answer.error) {
      setSaid(answer.error === 'earlier_invitation' ? `${capital(inWords(other.name))} has asked you already. Answer it first.` : answer.message || `Could not ask ${inWords(other.name)}`);
      return;
    }
    setSent(answer.invitation);
    refresh();
  }, [api, player, refresh, screenId]);

  const withdraw = useCallback(async () => {
    if (mine?.state === 'waiting') await api.cancel(mine.id, { by: screenId });
    setSent(null);
    refresh();
  }, [api, mine, refresh, screenId]);

  const computer = useMemo(
    () => ({ id: 'computer', label: 'Play the computer', primary: true, onChoose: async () => { await withdraw(); onComputer(); } }),
    [onComputer, withdraw],
  );

  const choices = useMemo(() => {
    if (mine?.state === 'accepted') return [];
    if (mine?.state === 'waiting') return [{ id: 'cancel', label: 'Cancel', onChoose: withdraw }, { ...computer, primary: false }];
    const other = lobby?.invite.find((screen) => screen.screenId === mine?.to.screenId);
    if (mine) {
      const again = other?.available ? [{ id: 'again', label: 'Ask again', primary: true, onChoose: () => invite(other) }] : [];
      return [...again, { ...computer, primary: !again.length }, { id: 'lobby', label: 'Back to the lobby', onChoose: withdraw }];
    }
    const screens = (lobby?.invite ?? []).map((screen) => ({
      id: `invite-${screen.screenId}`,
      label: `Invite ${inWords(screen.name)}`,
      detail: screen.available ? null : screen.because,
      // A choice that cannot be made still has its key, and choosing it says why.
      onChoose: screen.available ? () => invite(screen) : () => setSaid(screen.because),
    }));
    // Somebody from outside the household: the same live chess, offered to whoever asks from the friends page.
    const visitor = onVisitor ? [{ id: 'visitor', label: 'Let a visitor join', onChoose: onVisitor }] : [];
    return [...screens, ...visitor, computer];
  }, [computer, invite, lobby, mine, onVisitor, withdraw]);

  let card = { title: 'Who do you want to play?', body: null };
  if (!lobby) card = { title: 'Who do you want to play?', body: 'The station is not answering, so only the computer is here.' };
  if (mine?.state === 'waiting') {
    card = { title: `Waiting for ${inWords(mine.to.screenName)}`, body: 'Somebody there has two minutes to answer.' };
  } else if (mine?.state === 'accepted') {
    card = { title: `${capital(inWords(mine.to.screenName))} is in`, body: 'Starting the game.' };
  } else if (mine) {
    card = endedCard(mine);
  }

  return (
    <ChessChoices
      title={card.title}
      body={card.body}
      avatar={player?.id ? { id: player.id, name: player.name } : null}
      status={said}
      choices={choices}
      activeNotes={activeNotes}
      label="Chess lobby"
    />
  );
}
