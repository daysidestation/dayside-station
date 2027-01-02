import { useCallback, useEffect, useRef, useState } from 'react';
import ProfileAvatar from '../../../../frontend/src/lib/identity/ProfileAvatar.jsx';
import { ANSWER_KEY_NAMES } from '../portable/together.mjs';
import { useInviteAnswerKeys } from './useInviteAnswerKeys.js';
import { maskAnswerKeys } from './togetherKeys.js';
import './InviteLayer.scss';

const TITLES = { chess: 'chess', checkers: 'checkers', 'connect-four': 'Connect Four' };

/**
 * Somebody is waiting. The invitation takes the front of the screen and asks one thing, answered with a solo tap of a
 * piano key (each answer wears its key: C7 plays, G6 is not now) or a tap or a click.
 *
 * `blocked` is a reason this screen cannot play now ("Finish school first"): then there is no Play, and Not now says why.
 * `checking` is true while this screen has not yet learned whether it may play: the reason is "Checking…", there is no Play,
 * and a C7 tap is not counted. Not now still answers.
 * `soloKeyTap` is the host's `useSoloKeyTap` (see `useInviteAnswerKeys`).
 * `activeNotes` must be the host's UNMASKED feed: while this layer shows, C7 and G6 are left out of what every other
 * note reader gets (`maskAnswerKeys`), so the answering tap never reaches the game underneath.
 * `onAnswer(invitation, play, blocked)` resolves to false when the answer did not get through.
 */
export default function InviteLayer({ invitation, activeNotes, soloKeyTap, onAnswer, blocked = null, checking = false }) {
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  const sendingRef = useRef(false);
  useEffect(() => maskAnswerKeys(), []);

  const answer = useCallback(async (play) => {
    if (sendingRef.current || (play && (blocked || checking))) return;
    sendingRef.current = true;
    setSending(true);
    const ok = await onAnswer(invitation, play, play || checking ? null : blocked);
    setFailed(ok === false);
    sendingRef.current = false;
    setSending(false);
  }, [blocked, checking, invitation, onAnswer]);

  const { armed } = useInviteAnswerKeys({
    soloKeyTap,
    activeNotes,
    onPlay: () => answer(true),
    onNotNow: () => answer(false),
  });

  const { from } = invitation;
  const who = from.player?.name || from.screenName;
  const title = TITLES[invitation.title] ?? invitation.title;
  return (
    <div className="game-invitation" data-armed={armed ? 'true' : 'false'} role="alertdialog" aria-live="assertive" aria-label={`${who} wants to play ${title}`}>
      <section className="game-invitation__card">
        <ProfileAvatar id={from.player?.id ?? from.screenId} name={who} size={160} />
        <h2 className="game-invitation__title">{`${who} wants to play ${title}`}</h2>
        <p className="game-invitation__from">{`From the ${from.screenName.toLowerCase()}`}</p>
        {checking && !blocked && <p className="game-invitation__note" role="status">Checking…</p>}
        {blocked && <p className="game-invitation__note" role="status">{blocked}</p>}
        {failed && <p className="game-invitation__note" role="alert">That didn&apos;t get through. Try again.</p>}
        <div className="game-invitation__answers">
          {!blocked && !checking && (
            <button type="button" className="game-invitation__answer game-invitation__answer--play" disabled={sending} onClick={() => answer(true)}>
              <b>Play</b><i>{`key ${ANSWER_KEY_NAMES.play}`}</i>
            </button>
          )}
          <button type="button" className="game-invitation__answer" disabled={sending} onClick={() => answer(false)}>
            <b>Not now</b><i>{`key ${ANSWER_KEY_NAMES.notNow}`}</i>
          </button>
        </div>
      </section>
    </div>
  );
}
