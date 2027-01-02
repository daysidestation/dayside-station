import { useMemo } from 'react';
import ProfileAvatar from '../../../../../frontend/src/lib/identity/ProfileAvatar.jsx';
import { bindNoteSlots, SELECTION_NOTES, useNoteSelection } from '../game-platform/input/useNoteSelection.js';
import './ChessChoices.scss';

/**
 * A card that asks what to do next, answered with a key of the piano or a tap. Each choice wears the key that picks it,
 * the same row of white keys (C4 up) every piano list uses (`bindNoteSlots` over `SELECTION_NOTES`), so a screen without
 * touch plays it as it plays the menus. The keys are the piano's only input here: nothing reads the computer keyboard.
 *
 * `choices`: { id, label, detail?, primary?, disabled?, onChoose }. A disabled choice still has its key, and choosing it
 * says why it cannot be chosen (`detail`).
 */
export default function ChessChoices({ title, body = null, avatar = null, status = null, choices, activeNotes = null, label = 'Chess' }) {
  const { slots } = useMemo(() => bindNoteSlots(choices, SELECTION_NOTES), [choices]);
  const keyed = useMemo(() => slots.map(({ item, noteName }) => ({ ...item, noteName })), [slots]);
  useNoteSelection({
    activeNotes,
    slots,
    onSelect: (choice) => { if (!choice.disabled) choice.onChoose(); },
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
