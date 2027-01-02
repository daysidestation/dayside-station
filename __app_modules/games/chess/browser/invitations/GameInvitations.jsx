import { useCallback, useEffect } from 'react';
import { setHandoff, setHouseScreen } from './handoff.js';
import InvitationCard from './InvitationCard.jsx';
import { useScreenInvitations } from './useScreenInvitations.js';

/**
 * A screen's place in the house's games. It checks in, so the other screens know this one is on and who is here, and it
 * shows an invitation the moment one arrives, over whatever the screen is showing.
 *
 * Play seats this screen's player in the game the other screen offered, then `onPlay(invitation)` opens that game here
 * (the host knows how: the tablet goes to its address, the office opens the piano). Not now tells the inviter and gives
 * the screen back exactly as it was.
 *
 * @param {Object} props
 * @param {string} props.screenId  'piano' or 'office'
 * @param {{ id: string, name: string }|null} props.player  who is signed in here; null answers as the screen's guest
 * @param {Map} props.activeNotes  the notes held now
 * @param {(invitation: Object) => void} props.onPlay
 * @param {string|null} [props.blocked]  why this screen cannot play now, in words
 */
export default function GameInvitations({ screenId, player, activeNotes, onPlay, blocked = null }) {
  const { view, check, api } = useScreenInvitations({ screenId, player });
  useEffect(() => { setHouseScreen(screenId); return () => setHouseScreen(null); }, [screenId]);

  const answer = useCallback(async (invitation, yes, reason) => {
    const sent = await api.answer(invitation.id, { screenId, yes, player, ...(reason ? { reason } : {}) });
    await check();
    // Gone before it was answered: nothing to open, and nothing left to show.
    if (sent.error && sent.status !== 0 && sent.status < 500) return true;
    if (sent.error) return false;
    if (yes) {
      setHandoff({ mode: 'join', gameId: invitation.gameId, invitationId: invitation.id, fromScreen: { id: invitation.from.screenId, name: invitation.from.screenName } });
      onPlay?.(sent.invitation);
    }
    return true;
  }, [api, check, onPlay, player, screenId]);

  const { incoming } = view;
  return incoming ? <InvitationCard key={incoming.id} invitation={incoming} activeNotes={activeNotes} onAnswer={answer} blocked={blocked} /> : null;
}
