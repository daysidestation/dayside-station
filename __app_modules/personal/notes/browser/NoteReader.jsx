import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Button, ErrorState, LoadingState, Select, StateMessage, UiIcon } from '@/lib/ui';

/** The reader's one empty message, centred in the pane. */
export function ReaderMessage({ title, hint, action, icon = 'notes' }) {
  return <div className="notes-reader__message">
    <StateMessage state="empty" className="notes-reader__state" title={title} detail={hint || undefined}
      icon={<UiIcon name={icon} size={32} className="notes-reader__state-icon" />}>
      {action && <Button density="compact" variant="secondary" onClick={action.onClick}>{action.label}</Button>}
    </StateMessage>
  </div>;
}

/**
 * The right pane: the editor when a draft is open, otherwise the open note,
 * otherwise one empty message. It fills the width the list leaves it.
 */
export default function NoteReader({
  draft, onDraftChange, onSave, onCancel, busy, opening, detailError, onRetry, note, actionError,
  notebookOptions, notebookName, sourceHref, onEdit, onTrash, empty,
}) {
  return <section className="notes-reader" aria-label="Reader">
    <div className="notes-reader__body">
      {actionError && <p role="alert" className="notes-reader__alert">{actionError.message}</p>}
      {draft ? <form className="notes-reader__editor" onSubmit={onSave}>
        <label>Title<input className="ds-input" required value={draft.title} disabled={busy}
          onChange={event => onDraftChange({ ...draft, title: event.target.value })} /></label>
        <label>Notebook<Select density="compact" required value={draft.parent_id} disabled={busy}
          onChange={event => onDraftChange({ ...draft, parent_id: event.target.value })}>
          <option value="">Choose a notebook</option>
          {notebookOptions}
        </Select></label>
        <label>Markdown<textarea className="ds-input notes-reader__source" rows={14} value={draft.body} disabled={busy}
          onChange={event => onDraftChange({ ...draft, body: event.target.value })} /></label>
        <div className="notes-reader__actions">
          <Button type="submit" density="compact" busy={busy} disabled={!draft.title.trim() || !draft.parent_id}>Save</Button>
          <Button variant="secondary" density="compact" disabled={busy} onClick={onCancel}>Cancel</Button>
        </div>
      </form> : opening ? <LoadingState label="note" />
        : detailError ? <ErrorState label="Note" error={detailError.error} onRetry={onRetry} />
        : note ? <article className="notes-reader__note">
          <h2 className="notes-reader__title">{note.title || 'Untitled'}</h2>
          {notebookName(note.parent_id) && <p className="notes-reader__meta">{notebookName(note.parent_id)}</p>}
          {sourceHref && <p className="notes-reader__meta"><a href={sourceHref} target="_blank" rel="noreferrer">Source</a></p>}
          <div className="notes-reader__actions">
            <Button variant="secondary" density="compact" disabled={busy} onClick={onEdit}>Edit</Button>
            <Button variant="secondary" density="compact" busy={busy} onClick={onTrash}>Move to Trash</Button>
          </div>
          <div className="notes-reader__markdown">
            <ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml>{note.body}</ReactMarkdown>
          </div>
        </article> : null}
    </div>
    {!draft && !opening && !detailError && !note && empty && <ReaderMessage {...empty} />}
  </section>;
}
