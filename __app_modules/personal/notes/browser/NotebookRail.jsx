import { useRef } from 'react';
import { Button, LoadingState, Select, SkeletonText, UiIcon } from '@/lib/ui';
import { orderNotebooks } from './notebookOrder.js';
import { moveFocus } from './rovingFocus.js';

function RailItem({ icon, label, count, depth = 0, active, onClick }) {
  return <li>
    <Button bare className="notes-rail__item" aria-current={active ? 'true' : undefined}
      style={depth ? { '--notes-depth': depth } : undefined} onClick={onClick}>
      <UiIcon name={icon} className="notes-rail__icon" />
      <span className="notes-rail__label">{label}</span>
      <span className="notes-rail__count">{count}</span>
    </Button>
  </li>;
}

function noteCounts(notes) {
  const counts = new Map();
  for (const item of notes ?? []) counts.set(item.notebookId, (counts.get(item.notebookId) ?? 0) + 1);
  return counts;
}

/**
 * The rail on a phone: the same choices and counts as a native select, for the
 * list header. Nested notebooks are indented with non-breaking spaces.
 */
export function NotebookSelect({ notebooks, notes, folder, onSelect }) {
  const counts = noteCounts(notes);
  return <Select density="compact" className="notes-list__picker" aria-label="Show notebook" value={folder}
    onChange={event => onSelect(event.target.value)}>
    <option value="">{notes ? `All notes (${notes.length})` : 'All notes'}</option>
    {orderNotebooks(notebooks ?? []).map(({ item, depth }) => <option key={item.id} value={item.id}>
      {`${'\u00a0\u00a0'.repeat(depth)}${item.title || 'Untitled'} (${counts.get(item.id) ?? 0})`}
    </option>)}
  </Select>;
}

/** The notebook rail: "All notes" plus every notebook, each with its note count. */
export default function NotebookRail({ notebooks, notes, folder, onSelect, timing, loading }) {
  const listRef = useRef(null);
  const counts = noteCounts(notes);
  const total = notes?.length;

  return <nav className="notes-rail" aria-label="Notebooks">
    <h2 className="notes-pane__label">Notebooks</h2>
    <ul ref={listRef} className="notes-rail__list" onKeyDown={event => {
      if (moveFocus(listRef.current, event.key)) event.preventDefault();
    }}>
      <RailItem icon="notes" label="All notes" count={total} active={!folder} onClick={() => onSelect('')} />
      {loading && <li><LoadingState timing={timing} placeholder={NotebookRailShape} label="notebooks" /></li>}
      {orderNotebooks(notebooks ?? []).map(({ item, depth }) => <RailItem key={item.id} icon="notebook"
        label={item.title || 'Untitled'} count={counts.get(item.id) ?? 0} depth={depth}
        active={folder === item.id} onClick={() => onSelect(item.id)} />)}
    </ul>
  </nav>;
}

function NotebookRailShape() {
  return <div aria-hidden="true" className="notes-rail__list">
    {Array.from({ length: 3 }, (_, index) => <div key={index} className="notes-rail__item">
      <SkeletonText width="65%" />
    </div>)}
  </div>;
}
