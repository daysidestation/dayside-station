import { forwardRef, useRef } from 'react';
import { Button, LoadingState, UiIcon } from '@/lib/ui';
import { moveFocus } from './rovingFocus.js';

const formatDate = time => (time ? new Date(time).toLocaleDateString() : '');

/**
 * The middle pane: the current notebook's name with the one primary action
 * (New note), a search-as-you-type field, and the notes themselves. Empty and
 * error messages belong to the reader, so this column never shows a second one.
 */
const NoteList = forwardRef(function NoteList({
  title, search, onSearchChange, onSearchSubmit, onSearchClear, notes, loading, reconnecting,
  selectedId, busy, notebookName, onOpen, onNew, newDisabled,
}, searchRef) {
  const listRef = useRef(null);
  const arrows = event => {
    if (moveFocus(listRef.current, event.key)) event.preventDefault();
  };

  return <section className="notes-list" aria-label="Note list">
    <header className="notes-list__header">
      <div className="notes-list__heading">
        <h2 className="notes-list__title">{title}</h2>
        <Button density="compact" className="notes-list__new" onClick={onNew} disabled={newDisabled}>
          <UiIcon name="plus" />New note
        </Button>
      </div>
      <form role="search" className="notes-list__search" onSubmit={event => { event.preventDefault(); onSearchSubmit(); }}>
        <UiIcon name="search" className="notes-list__search-icon" />
        <input ref={searchRef} type="search" className="ds-input notes-list__search-input" aria-label="Search notes"
          placeholder="Search notes" value={search} autoComplete="off" spellCheck={false}
          onChange={event => onSearchChange(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Escape' && search) {
              event.preventDefault();
              onSearchClear();
            } else if (event.key === 'ArrowDown') {
              arrows(event);
            }
          }} />
        {!search && <kbd className="notes-list__search-key" aria-hidden="true">/</kbd>}
      </form>
      {reconnecting && <p role="status" className="notes-list__status">Reconnecting…</p>}
    </header>
    {loading ? <LoadingState label="notes" className="notes-list__loading" />
      : notes?.length ? <ul ref={listRef} className="notes-list__items" onKeyDown={arrows}>
        {notes.map(item => <li key={item.id}>
          <Button bare className="notes-list__item" disabled={busy}
            aria-current={selectedId === item.id ? 'true' : undefined} onClick={() => onOpen(item.id)}>
            <span className="notes-list__item-title">{item.title || 'Untitled'}</span>
            <span className="notes-list__item-meta">
              {[notebookName(item.parent_id), formatDate(item.updated_time)].filter(Boolean).join(' · ')}
            </span>
          </Button>
        </li>)}
      </ul> : null}
  </section>;
});

export default NoteList;
