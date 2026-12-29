import PassageMedallion from './PassageMedallion.jsx';
import GemIcon from '../../../../../../../frontend/src/lib/icons/GemIcon.jsx';
import { POLISH_DIAMOND_COLOR } from './polishAwards.js';
import Icon from '../../../ui/icons/Icon.jsx';
import './LevelLadder.scss';

/** A level not earned yet: the outline of its medallion or stone. */
const Outline = ({ level }) => (level === 'diamond'
  ? <svg viewBox="0 0 36 36" width="100%" height="100%" aria-hidden="true"><path d="M18 31 4.5 14.5 10 6.5h16l5.5 8z" fill="none" stroke="currentColor" strokeWidth="3" strokeLinejoin="round" /></svg>
  : <svg viewBox="0 0 36 36" width="100%" height="100%" aria-hidden="true"><circle cx="18" cy="18" r="14.5" fill="none" stroke="currentColor" strokeWidth="3" /></svg>);
const Earned = ({ item }) => (item.level === 'diamond' ? <GemIcon size="100%" color={POLISH_DIAMOND_COLOR} /> : <PassageMedallion state={item.medallion} size="100%" />);

/**
 * The one level ladder of a piece: Bronze → Silver → Gold → Diamond (`levelLadder` in passageRail.js).
 * Earned levels show their medallion, the lap the child is on is ringed with its count under the row
 * ("Bronze · 2 of 3"), later levels are outlines in the muted ink. The path and the board both draw
 * it; the board adds the one quiet "earn a Pearl" (`pearlOffered`) under the count when that lap pays one.
 */
// `variant="word"` (the drill's coach rail, 2026-11-24): the rungs and the level's word only ("Bronze"), no count.
// In the word variant only (2026-12-02, the ladder goes back a level): `back` / `forward` draw a solid chevron at the word's left
// / right edge where a swipe goes somewhere, and a rung `rungLabel` names (with `onRung`) is its own button.
// `note` (word variant, the office screen): one quiet line under the word, how to move on where nothing can be pressed.
export default function LevelLadder({ ladder, pearlOffered = false, className = '', variant = 'count', back = false, forward = false, onRung = null, rungLabel = null, note = null }) {
  if (!ladder) return null;
  const pearl = pearlOffered && ladder.pearlLevel;
  const word = variant === 'word';
  const labelOf = (item) => (word && onRung && rungLabel ? rungLabel(item.level, item) ?? null : null);
  // Read only through the group's label, unless a rung is a button of its own.
  const anyButton = ladder.levels.some((item) => labelOf(item));
  return <div className={`piano-level-ladder${className ? ` ${className}` : ''}`} role="group" data-level={ladder.current} data-variant={variant} data-note={word && note ? '' : undefined}
    aria-label={`Levels for this piece: ${ladder.text}${pearl ? ', earn a Pearl' : ''}`}>
    <ol className="piano-level-ladder__rungs" aria-hidden={anyButton ? undefined : 'true'}>
      {ladder.levels.map((item) => {
        const medallion = item.state === 'earned' ? <Earned item={item} /> : <Outline level={item.level} />;
        const label = labelOf(item);
        return <li key={item.level} data-level={item.level} data-state={item.state}>
          {label ? <button type="button" className="piano-level-ladder__rung" aria-label={label}
            onClick={(event) => { event.stopPropagation(); onRung(item.level, item); }}>{medallion}</button>
            : <span aria-hidden="true" className="piano-level-ladder__medallion">{medallion}</span>}
        </li>;
      })}
    </ol>
    <p className="piano-level-ladder__count" aria-hidden="true">
      {word && back && <span className="piano-level-ladder__chevron" data-direction="back" data-icon="chevron-left"><Icon name="chevron-left" /></span>}
      <strong>{word ? ladder.word ?? ladder.text : ladder.text}</strong>
      {pearl && <span>earn a Pearl</span>}
      {word && forward && <span className="piano-level-ladder__chevron" data-direction="forward" data-icon="chevron-right"><Icon name="chevron-right" /></span>}
    </p>
    {word && note && <p className="piano-level-ladder__note">{note}</p>}
  </div>;
}
