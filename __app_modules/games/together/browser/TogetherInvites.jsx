import { useCallback, useEffect } from 'react';
import { setHandoff, setHouseScreen } from './handoff.js';
import InviteLayer from './InviteLayer.jsx';
import { useTogether } from './useTogether.js';

/** Whoever answers for a screen nobody is signed in at is a guest: the game still starts, and records nothing for them. */
const inviteeOf = (player) => (player?.id ? { id: player.id, name: player.name ?? player.id, guest: false } : { id: null, name: '', guest: true });

/**
 * A screen's place in the house's two-player games. The screen's invitation takes the front of it, over whatever it shows.
 *
 * Play starts the game (the station seats both players), then `onPlay(invitation)` opens that game here (the host knows
 * how: the kiosk goes to its address, the office opens the piano). Not now tells the inviter and gives the screen back
 * exactly as it was.
 *
 * @param {Object} props
 * @param {string} props.screenId  this screen's id in `together.screens`
 * @param {{ id: string, name: string }|null} props.player  who is signed in here; null answers as a guest
 * @param {Map} props.activeNotes  the notes held now
 * @param {Function} props.soloKeyTap  the piano's `useSoloKeyTap`
 * @param {(invitation: Object) => void} props.onPlay
 * @param {string|null} [props.blocked]  why this screen cannot play now, in words
 * @param {boolean} [props.checking]  this screen has not yet learned whether it may play: no Play is offered until it has
 * @param {(invitation: Object) => {blocked: string|null, checking: boolean}} [props.gateFor]  the same, asked of the invitation
 *   shown (it depends on the title: an admin may keep some games for a player); replaces `blocked` and `checking`
 */
export default function TogetherInvites({ screenId, player, activeNotes, soloKeyTap, onPlay, blocked = null, checking = false, gateFor }) {
  const { shown, api, refresh } = useTogether({ screenId });
  useEffect(() => { setHouseScreen(screenId); return () => setHouseScreen(null); }, [screenId]);

  const answer = useCallback(async (invitation, play, reason) => {
    const sent = reason && !play
      ? await api.report(invitation.id, { by: screenId, blocked: { reason } })
      : await api.answer(invitation.id, { by: screenId, play, invitee: inviteeOf(player) });
    await refresh();
    // Gone before it was answered (taken back, ran out, answered elsewhere): nothing to open, nothing left to show.
    if (sent.error && sent.status !== 0 && sent.status < 500 && sent.error !== 'game_unavailable') return true;
    if (sent.error) return false;
    if (play) {
      setHandoff({ mode: 'join', gameId: sent.invitation.gameId, peer: { id: invitation.from.screenId, name: invitation.from.screenName } });
      onPlay?.(sent.invitation);
    }
    return true;
  }, [api, onPlay, player, refresh, screenId]);

  const gate = shown && gateFor ? gateFor(shown) : { blocked, checking };
  return shown ? <InviteLayer key={shown.id} invitation={shown} activeNotes={activeNotes} soloKeyTap={soloKeyTap} onAnswer={answer} blocked={gate.blocked} checking={gate.checking} /> : null;
}
