import { forwardRef, useRef } from 'react';
import { Button, DataSlot, SkeletonText, UiIcon } from '@/lib/ui';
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
  title, search, onSearchChange, onSearchSubmit, onSearchClear, notes, outcome, timing, onRetry, reconnecting,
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
      <div className="notes-list__status" role="status">
        {reconnecting && <><span>Reconnecting…</span>{notes && <Button bare onClick={onRetry}>Retry</Button>}</>}
      </div>
    </header>
    <DataSlot componentId="NoteList" regionId="list" timing={timing} name="notes"
      outcome={outcome} onRetry={onRetry} placeholder={NoteListListShape}
      empty={empty && <ReaderMessage {...empty} />} className="notes-list__results">
      {notes?.length ? <ul ref={listRef} className="notes-list__items" onKeyDown={arrows}>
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
    </DataSlot>
  </section>;
});

export default NoteList;

function NoteListListShape() {
  return <ul className="notes-list__items" aria-hidden="true">
    {Array.from({ length: 6 }, (_, i) => <li key={i}>
      <div className="notes-list__item">
        <span className="notes-list__item-title"><SkeletonText width="75%" /></span>
        <span className="notes-list__item-meta"><SkeletonText width="45%" /></span>
      </div>
    </li>)}
  </ul>;
}
