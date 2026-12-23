import { useRef } from 'react';
import { Button, Select, UiIcon } from '@/lib/ui';
import { moveFocus } from './rovingFocus.js';

/** Notebooks in tree order: each parent followed by its children, with a depth for indenting. */
export function orderNotebooks(notebooks = []) {
  const ids = new Set(notebooks.map(item => item.id));
  const children = new Map();
  for (const item of notebooks) {
    const parent = item.parent_id && ids.has(item.parent_id) ? item.parent_id : '';
    children.set(parent, [...(children.get(parent) ?? []), item]);
  }
  const ordered = [];
  const visit = (parent, depth) => {
    for (const item of children.get(parent) ?? []) {
      ordered.push({ item, depth });
      if (depth < 8) visit(item.id, depth + 1);
    }
  };
  visit('', 0);
  return ordered;
}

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
  for (const item of notes ?? []) counts.set(item.parent_id, (counts.get(item.parent_id) ?? 0) + 1);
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
    <option value="">{`All notes (${notes?.length ?? 0})`}</option>
    {orderNotebooks(notebooks ?? []).map(({ item, depth }) => <option key={item.id} value={item.id}>
      {`${'\u00a0\u00a0'.repeat(depth)}${item.title || 'Untitled'} (${counts.get(item.id) ?? 0})`}
    </option>)}
  </Select>;
}

/** The notebook rail: "All notes" plus every notebook, each with its note count. */
export default function NotebookRail({ notebooks, notes, folder, onSelect }) {
  const listRef = useRef(null);
  const counts = noteCounts(notes);
  const total = notes?.length ?? 0;

  return <nav className="notes-rail" aria-label="Notebooks">
    <h2 className="notes-pane__label">Notebooks</h2>
    <ul ref={listRef} className="notes-rail__list" onKeyDown={event => {
      if (moveFocus(listRef.current, event.key)) event.preventDefault();
    }}>
      <RailItem icon="notes" label="All notes" count={total} active={!folder} onClick={() => onSelect('')} />
      {orderNotebooks(notebooks ?? []).map(({ item, depth }) => <RailItem key={item.id} icon="notebook"
        label={item.title || 'Untitled'} count={counts.get(item.id) ?? 0} depth={depth}
        active={folder === item.id} onClick={() => onSelect(item.id)} />)}
    </ul>
  </nav>;
}
