import { useCallback, useEffect, useRef, useState } from 'react';
import ProfileAvatar from '../../../../../frontend/src/lib/identity/ProfileAvatar.jsx';
import { INVITATION_KEYS } from '../../portable/invitations.mjs';
import { useNotePress } from './useNotePress.js';
import './InvitationCard.scss';

/** An answer this soon after the card appears is taken for a press meant for what was there before. */
export const ANSWER_AFTER_MS = 700;

const TITLES = { chess: 'chess', checkers: 'checkers', 'connect-four': 'Connect Four' };

/**
 * Somebody is waiting. It takes the front of the screen and asks one thing, answered with one press of a piano key
 * (the keys are written on the answers) or a tap or a click. While it is up, those two keys mean Play and Not now.
 *
 * `blocked` is a reason this screen cannot play now ("Finish school first"): then there is no Play.
 */
export default function InvitationCard({ invitation, activeNotes, onAnswer, blocked = null }) {
  const shownAt = useRef(Date.now());
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  const sendingRef = useRef(false);
  useEffect(() => { shownAt.current = Date.now(); setFailed(false); }, [invitation.id]);

  const answer = useCallback(async (yes) => {
    if (sendingRef.current || Date.now() - shownAt.current < ANSWER_AFTER_MS) return;
    if (yes && blocked) return;
    sendingRef.current = true;
    setSending(true);
    const ok = await onAnswer(invitation, yes, yes ? null : blocked);
    setFailed(ok === false);
    sendingRef.current = false;
    setSending(false);
  }, [blocked, invitation, onAnswer]);

  useNotePress(activeNotes, (note) => {
    if (note === INVITATION_KEYS.play.note) answer(true);
    else if (note === INVITATION_KEYS.notNow.note) answer(false);
  });
  // A computer keyboard, for a screen that has one. Taken before anything else on the page sees it.
  useEffect(() => {
    const onKey = (event) => {
      if (event.key !== 'Enter' && event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      answer(event.key === 'Enter');
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [answer]);

  const { from } = invitation;
  const title = TITLES[invitation.title] ?? invitation.title;
  return (
    <div className="game-invitation" role="alertdialog" aria-live="assertive" aria-label={`${from.player.name} wants to play ${title}`}>
      <section className="game-invitation__card">
        <ProfileAvatar id={from.player.id} name={from.player.name} size={160} />
        <h2 className="game-invitation__title">{`${from.player.name} wants to play ${title}`}</h2>
        <p className="game-invitation__from">{`From the ${from.screenName.toLowerCase()}`}</p>
        {blocked && <p className="game-invitation__note" role="status">{blocked}</p>}
        {failed && <p className="game-invitation__note" role="alert">That didn&apos;t get through. Try again.</p>}
        <div className="game-invitation__answers">
          {!blocked && (
            <button type="button" className="game-invitation__answer game-invitation__answer--play" disabled={sending} onClick={() => answer(true)}>
              <b>Play</b><i>{`key ${INVITATION_KEYS.play.name}`}</i>
            </button>
          )}
          <button type="button" className="game-invitation__answer" disabled={sending} onClick={() => answer(false)}>
            <b>Not now</b><i>{`key ${INVITATION_KEYS.notNow.name}`}</i>
          </button>
        </div>
      </section>
    </div>
  );
}
