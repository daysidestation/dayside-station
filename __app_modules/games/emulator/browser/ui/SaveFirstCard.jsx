import React from 'react';

/**
 * The garage arcade's start card: two ways on, the in-game save first, so A pressed without reading opens it. The owner
 * keeps this card as it is; every other page has LaunchCard. EmulatorConsole.garageCard.test.jsx holds it whole.
 *
 * @param {object} props
 * @param {Array<{ id: 'continue'|'where-stopped', at: string|null }>} props.choices  `saveFirstChoices`
 * @param {(id: string) => void} props.onPick
 * @param {(() => void)|null} props.onExit
 * @param {React.Ref<HTMLDivElement>} props.sheetRef  holds the buttons the console's D-pad moves over
 */
export function SaveFirstCard({ choices, onPick, onExit = null, sheetRef }) {
  return (
    <div className="emulator-progress-overlay" role="dialog" aria-modal="true" aria-label="Choose your saved game">
      <div className="emulator-progress-card" ref={sheetRef}>
        {choices.map(({ id, at }) => (
          <button type="button" key={id} {...(id === 'continue' ? { 'data-autofocus': true } : {})} onClick={() => onPick(id)}>
            {id === 'continue' ? 'Continue your save' : `Back to where you stopped${at ? ` · ${new Date(at).toLocaleString()}` : ''}`}
          </button>
        ))}
        {onExit && <button type="button" onClick={onExit}>Exit game</button>}
      </div>
    </div>
  );
}
