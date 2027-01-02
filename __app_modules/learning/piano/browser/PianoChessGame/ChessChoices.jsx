import { useMemo } from 'react';
import ProfileAvatar from '../../../../../frontend/src/lib/identity/ProfileAvatar.jsx';
import { useNotePress } from '../../../../games/chess/browser/live.mjs';
import { LAUNCHER_NOTES } from '../game-platform/launcher/launcherNotes.js';
import './ChessChoices.scss';

const NOTE_NAMES = ['C4', 'D4', 'E4', 'F4', 'G4', 'A4', 'B4', 'C5', 'D5', 'E5'];

/**
 * A card that asks what to do next, answered with a key of the piano or a tap. Each choice wears the key that picks it,
 * the same row of white keys (C4 up) the game launcher uses, so a screen without touch plays it as it plays the launcher.
 *
 * `choices`: { id, label, detail?, primary?, disabled?, onChoose }. A disabled choice still has its key, and choosing it
 * says why it cannot be chosen (`detail`).
 */
export default function ChessChoices({ title, body = null, avatar = null, status = null, choices, activeNotes = null, label = 'Chess' }) {
  const keyed = useMemo(() => choices.slice(0, LAUNCHER_NOTES.length).map((choice, i) => ({ ...choice, note: LAUNCHER_NOTES[i], noteName: NOTE_NAMES[i] })), [choices]);
  useNotePress(activeNotes, (note) => {
    const choice = keyed.find((each) => each.note === note);
    if (choice && !choice.disabled) choice.onChoose();
  });
  return (
    <div className="chess-choices">
      <section className="chess-choices__card" aria-label={label}>
        {avatar && <ProfileAvatar id={avatar.id} name={avatar.name} size={96} />}
        <h2 className="chess-choices__title" role="status">{title}</h2>
        {body && <p className="chess-choices__body">{body}</p>}
        {status && <p className="chess-choices__status" role="status">{status}</p>}
        <ul className="chess-choices__list">
          {keyed.map((choice) => (
            <li key={choice.id}>
              <button
                type="button"
                className={`chess-choices__choice${choice.primary ? ' is-primary' : ''}${choice.disabled ? ' is-disabled' : ''}`}
                aria-disabled={choice.disabled || undefined}
                onClick={() => { if (!choice.disabled) choice.onChoose(); }}
              >
                <span className="chess-choices__key">{choice.noteName}</span>
                <span className="chess-choices__text">
                  <b>{choice.label}</b>
                  {choice.detail && <i>{choice.detail}</i>}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
