import { ArticleShape } from '#frontend/lib/ui/LoadingLayouts.jsx';
import { useEffect, useId, useState } from 'react';
import ReactMarkdown, { defaultUrlTransform } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { NotePicture, isNotePicture } from './NotePicture.jsx';
import { Button, ErrorState, LoadingState, Select, StateMessage, UiIcon } from '@/lib/ui';

// A picture slot contains block markup. Keep ordinary Markdown paragraphs native.
function Paragraph({ node, children }) {
  return node.children.some(child => child.tagName === 'img')
    ? <div className="notes-reader__illustration">{children}</div> : <p>{children}</p>;
}

/** The reader's one empty message, centred in the pane, with at most one action and its error line. */
export function ReaderMessage({ title, hint, action, error, icon = 'notes' }) {
  return <div className="notes-reader__message">
    <StateMessage state="empty" className="notes-reader__state" title={title} detail={hint || undefined}
      icon={<UiIcon name={icon} size={32} className="notes-reader__state-icon" />}>
      {action && <Button density="compact" variant={action.primary ? 'primary' : 'secondary'}
        className={action.icon ? 'notes-reader__icon-action' : ''} busy={action.busy} onClick={action.onClick}>
        {action.icon && <UiIcon name={action.icon} />}{action.label}
      </Button>}
      {error && <p role="alert" className="notes-reader__alert notes-reader__alert--centred">{error}</p>}
    </StateMessage>
  </div>;
}

/** Why Save is unavailable, or null when the draft can be saved. */
function saveReason(draft, hasNotebooks, filed) {
  const title = !draft.title.trim();
  if (!filed) return title ? 'Add a title to save.' : null;
  if (!draft.notebookId && !hasNotebooks) return 'There are no notebooks yet. Create the Inbox to save.';
  if (title && !draft.notebookId) return 'Add a title and choose a notebook to save.';
  if (title) return 'Add a title to save.';
  if (!draft.notebookId) return 'Choose a notebook to save.';
  return null;
}

/** A quiet square icon button; its accessible name and tooltip come from `label`. */
function ToolButton({ icon, label, className = '', ...props }) {
  return <Button variant="plain" density="compact" className={`notes-reader__tool ${className}`.trim()}
    aria-label={label} title={label} {...props}>
    <UiIcon name={icon} size={18} />
  </Button>;
}

function CopyLink({ address }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return undefined;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  // A browser gives no clipboard to a page without a secure address.
  if (!address || !navigator.clipboard) return null;
  return <ToolButton icon={copied ? 'check' : 'link'} label={copied ? 'Link copied' : 'Copy link'}
    onClick={() => navigator.clipboard.writeText(address).then(() => setCopied(true), () => {})} />;
}

/**
 * The right pane: the editor when a draft is open, otherwise the open note,
 * otherwise one empty message. It fills the width the list leaves it. With
 * `onBack` (a phone, where it is the only pane) its header leads with Back.
 */
export default function NoteReader({
  draft, refusal, onCheck, onDraftChange, onSave, onCancel, busy, opening, timing, detailError, onRetry, note, actionError,
  notebookOptions, notebookName, sourceHref, onEdit, onTrash, empty, onCreateInbox, creatingInbox, inboxError, filed = true,
  onBack = null, onTidy, tidying = false, address,
}) {
  const reasonId = useId();
  const editorId = useId();
  const reason = refusal || (draft ? saveReason(draft, notebookOptions.length > 0, filed) : null);
  const back = onBack && <ToolButton icon="back" label="Back to notes" className="notes-reader__back" onClick={onBack} />;
  const editorLabel = note ? 'Edit note' : 'New note';
  const notebook = note && notebookName(note.notebookId);
  return <section className="notes-reader" aria-label="Reader">
    {draft ? <form className="notes-reader__editor" aria-labelledby={editorId} onSubmit={onSave}>
      <header className="notes-reader__header">
        <h2 id={editorId} className="notes-pane__label notes-reader__caption">{editorLabel}</h2>
        <div className="notes-reader__tools">
          {refusal && <Button density="compact" onClick={onCheck}>Check again</Button>}
          {filed && !refusal && !notebookOptions.length && <Button variant="secondary" density="compact" className="notes-reader__icon-action"
            busy={creatingInbox} onClick={onCreateInbox}><UiIcon name="plus" />Create Inbox</Button>}
          {draft.body.trim() && <Button variant="secondary" density="compact" busy={busy || tidying} onClick={onTidy}
            title="Find a title and lay the text out. Nothing is saved until you press Save.">Tidy up</Button>}
          <Button variant="secondary" density="compact" busy={busy} onClick={onCancel}>Cancel</Button>
          <Button type="submit" density="compact" busy={busy} disabled={!!reason}
            aria-describedby={reason ? reasonId : undefined}>Save</Button>
        </div>
      </header>
      <div className="notes-reader__fields">
        {reason && <p id={reasonId} className="notes-reader__reason">{reason}</p>}
        {actionError && <p role="alert" className="notes-reader__alert">{actionError.message}</p>}
        {inboxError && filed && !notebookOptions.length && <p role="alert" className="notes-reader__alert">{inboxError}</p>}
        <input className="ds-input notes-reader__title-field" aria-label="Title" placeholder="Title" required
          value={draft.title} disabled={busy} aria-busy={busy || undefined} onChange={event => onDraftChange({ ...draft, title: event.target.value })} />
        {filed && <label className="notes-reader__field">
          <span className="notes-reader__field-label">Notebook</span>
          <Select density="compact" required value={draft.notebookId ?? ''} disabled={busy} aria-busy={busy || undefined}
            onChange={event => onDraftChange({ ...draft, notebookId: event.target.value })}>
            <option value="">Choose a notebook</option>
            {notebookOptions}
          </Select>
        </label>}
        <textarea className="ds-input notes-reader__source" aria-label="Markdown" placeholder="Write in Markdown"
          value={draft.body} disabled={busy} aria-busy={busy || undefined} onChange={event => onDraftChange({ ...draft, body: event.target.value })} />
      </div>
    </form> : opening || detailError || note ? <article className="notes-reader__note">
      <header className="notes-reader__header">
        {back}
        {note && <>
          <h2 className="notes-reader__title" title={note.title || 'Untitled'}>{note.title || 'Untitled'}</h2>
          <div className="notes-reader__tools">
            <CopyLink key={address} address={address} />
            <ToolButton icon="edit" label="Edit" busy={busy} onClick={onEdit} />
            <ToolButton icon="trash" label="Move to Trash" className="notes-reader__tool--danger" busy={busy} onClick={onTrash} />
          </div>
        </>}
      </header>
      {!note && opening && <LoadingState componentId="NoteReader" regionId="article" timing={timing}
        placeholder={NoteReaderArticleShape} label="note" className="notes-reader__pending" />}
      {!note && detailError && <div className="notes-reader__pending"><ErrorState label="Note" error={detailError.error} onRetry={onRetry} /></div>}
      {note && <div className="notes-reader__body">
        <div className="notes-reader__refresh" role="status">
          {detailError && <>Couldn’t refresh note <Button bare onClick={onRetry}>Retry</Button></>}
        </div>
        {actionError && <p role="alert" className="notes-reader__alert">{actionError.message}</p>}
        {(notebook || sourceHref) && <p className="notes-reader__meta">
          {notebook && <span className="notes-reader__meta-item"><UiIcon name="notebook" />{notebook}</span>}
          {sourceHref && <a className="notes-reader__meta-item" href={sourceHref} target="_blank" rel="noreferrer">
            <UiIcon name="external" />Source</a>}
        </p>}
        <div className="notes-reader__markdown">
          <ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml components={{ img: NotePicture, p: Paragraph }}
            urlTransform={(address, key) => (key === 'src' && isNotePicture(address) ? address : defaultUrlTransform(address))}>{note.body}</ReactMarkdown>
        </div>
      </div>}
    </article> : <>
      {actionError && <p role="alert" className="notes-reader__alert notes-reader__alert--centred">{actionError.message}</p>}
      {empty && <ReaderMessage {...empty} />}
    </>}
  </section>;
}

function NoteReaderArticleShape() {
  return <ArticleShape count={7} className="notes-reader__note" />;
}
