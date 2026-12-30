import React from 'react';
import { ShownPicture } from './ShownPicture.jsx';
import './LaunchCard.scss';

/**
 * LaunchCard: what a person sees before a game opens, when there is something to choose or to know.
 *
 * @param {object} props
 * @param {ReturnType<typeof import('./launchCardCopy.js').launchCardCopy>} props.copy  the words; the main choice first
 * @param {string} props.title
 * @param {string|null} props.coverSrc
 * @param {string|null} props.personSrc    the player's own picture
 * @param {(id: string) => void} props.onPick
 * @param {(() => void)|null} props.onExit
 * @param {React.Ref<HTMLDivElement>} props.sheetRef  holds the buttons the console's D-pad moves over
 */
export function LaunchCard({ copy, title, coverSrc = null, personSrc = null, onPick, onExit = null, sheetRef }) {
  return (
    <div className="emulator-launch-card" role="dialog" aria-modal="true" aria-label={copy.heading}>
      <div className="emulator-launch-card__sheet" ref={sheetRef}>
        <ShownPicture src={coverSrc} className="emulator-launch-card__cover" />
        <div className="emulator-launch-card__body">
          <header className="emulator-launch-card__header">
            <ShownPicture src={personSrc} className="emulator-launch-card__person" />
            <div>
              <h2>{copy.heading}</h2>
              {copy.heading !== title && <p className="emulator-launch-card__title">{title}</p>}
            </div>
          </header>
          {copy.lines.map((line) => <p key={line} className="emulator-launch-card__line">{line}</p>)}
          <div className="emulator-launch-card__choices">
            {copy.choices.map(({ id, label, detail }, index) => (
              <button type="button" key={id} className={index === 0 ? 'is-main' : ''} {...(index === 0 ? { 'data-autofocus': true } : {})}
                onClick={() => onPick(id)}>
                <span className="emulator-launch-card__label">{label}</span>
                {detail && <span className="emulator-launch-card__detail">{detail}</span>}
              </button>
            ))}
            {onExit && (
              <button type="button" onClick={onExit}><span className="emulator-launch-card__label">Exit game</span></button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
