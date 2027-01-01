import { ListShape } from '#frontend/lib/ui/LoadingLayouts.jsx';
import { forwardRef, useRef } from 'react';
import { Button, LoadingState, UiIcon } from '@/lib/ui';
import { ReaderMessage } from './NoteReader.jsx';
import { moveFocus } from './rovingFocus.js';

const formatDate = time => (time ? new Date(time).toLocaleDateString() : '');

/**
 * The middle pane: the current notebook's name with New note, a
 * search-as-you-type field, and the notes themselves. Beside a reader the
 * empty message belongs to the reader; alone (on a phone) the list shows it,
 * and `picker` (the notebook selector) takes the heading's place.
 * New note is the page's primary action unless an editor holds that role.
 */
const NoteList = forwardRef(function NoteList({
  title, search, onSearchChange, onSearchSubmit, onSearchClear, notes, loading, reconnecting,
  selectedId, busy, notebookName, onOpen, onNew, newDisabled, newPrimary = true, picker = null, empty = null,
}, searchRef) {
  const listRef = useRef(null);
  const arrows = event => {
    if (moveFocus(listRef.current, event.key)) event.preventDefault();
  };

  return <section className="notes-list" aria-label="Note list">
    <header className="notes-list__header">
      <div className="notes-list__heading">
        {picker ?? <h2 className="notes-list__title">{title}</h2>}
        <Button density="compact" variant={newPrimary ? 'primary' : 'secondary'} className="notes-list__new"
          onClick={onNew} busy={newDisabled}>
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
    {loading ? <LoadingState componentId="NoteList" regionId="list"
      placeholder={NoteListListShape} label="notes" className="notes-list__loading" />
      : notes?.length ? <ul ref={listRef} className="notes-list__items" onKeyDown={arrows}>
        {notes.map(item => <li key={item.id}>
          <Button bare className="notes-list__item" busy={busy}
            aria-current={selectedId === item.id ? 'true' : undefined} onClick={() => onOpen(item.id)}>
            <span className="notes-list__item-title">{item.title || 'Untitled'}</span>
            <span className="notes-list__item-meta">
              {[notebookName(item.notebookId), formatDate(item.updatedAt)].filter(Boolean).join(' · ')}
            </span>
          </Button>
        </li>)}
      </ul> : empty ? <ReaderMessage {...empty} /> : null}
  </section>;
});

export default NoteList;

function NoteListListShape() {
  return <ListShape count={6} detail className="notes-list__items" itemClass="notes-list__item" />;
}
