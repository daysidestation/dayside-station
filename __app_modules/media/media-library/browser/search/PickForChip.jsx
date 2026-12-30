// "Pick for Den TV" in the search box: the device the next pick goes to. Its ✕ keeps the search and its words.
import React from 'react';
import { PlainButton } from '../shared/PlainButton.jsx';
import { UiIcon } from '@/lib/ui/UiIcon.jsx';
import { leftOutNote } from './pickFor.js';
import './Search.scss';

export function PickForChip({ pick, onRemove }) {
  const words = `Pick for ${pick.said}`;
  return (
    <span className="pick-for-chip" data-testid="search-pick-for" title={words}>
      <span className="pick-for-chip-words">{words}</span>
      {/* The box keeps its focus, and so its open list. */}
      <PlainButton className="pick-for-chip-remove" data-testid="search-pick-for-remove" aria-label={`Stop picking for ${pick.said}`}
        onMouseDown={(event) => event.preventDefault()} onClick={onRemove}>
        <UiIcon name="close" size={16} />
      </PlainButton>
    </span>
  );
}

/** At the end of the list: what the picked device can't take. */
export function LeftOutNote({ pick, as: Tag = 'p' }) {
  const note = leftOutNote(pick);
  return note ? <Tag className="pick-for-note" data-testid="search-left-out">{note}</Tag> : null;
}
