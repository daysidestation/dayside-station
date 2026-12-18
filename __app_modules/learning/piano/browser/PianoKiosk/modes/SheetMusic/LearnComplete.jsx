import React from 'react';

/**
 * LearnComplete — the end-of-piece card for Learn mode. Once a gated pass covers
 * the WHOLE piece (the loop's range spans every measure and it wrapped clean), the
 * piece is done: celebrate and offer the next rung ("Polish it" → prove it at
 * tempo) or another pass ("Practice again"). Closes the Learn journey instead of
 * silently looping forever at the end of it (audit M5/J6).
 *
 * Guided Perform ends on the same card with no grade and no next rung: its own
 * headline, "Play again", and no Polish button. On the office screen (no touch)
 * it draws no buttons at all and says which key starts again (`note`).
 *
 * @param {object} p
 * @param {boolean} p.open
 * @param {(() => void)|null} [p.onReplay] - restart from the top; no button without it
 * @param {(() => void)|null} [p.onPolish] - move to Polish (carry any practice range); no button without it
 * @param {string} [p.headline]
 * @param {string} [p.replayLabel]
 * @param {string|null} [p.note] - a line under the headline
 * @param {string} [p.label] - the dialog's accessible name
 */
export default function LearnComplete({ open, onReplay = null, onPolish = null, headline = 'You played every note!', replayLabel = 'Practice again', note = null, label = 'Learn complete' }) {
  if (!open) return null;
  return (
    <div className="piano-score-learn-complete" role="dialog" aria-label={label}>
      <div className="piano-score-learn-complete__headline">{headline}</div>
      {note && <p className="piano-score-learn-complete__note">{note}</p>}
      {(onReplay || onPolish) && (
        <div className="piano-score-learn-complete__actions">
          {onReplay && <button type="button" className="piano-score-btn piano-score-learn-again" onClick={onReplay}>{replayLabel}</button>}
          {onPolish && <button type="button" className="piano-score-btn piano-score-learn-polish" onClick={onPolish}>Polish it</button>}
        </div>
      )}
    </div>
  );
}
