import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { IconDownload, IconFolderOpen } from '@tabler/icons-react';
import { Button, DataSlot, FieldRow, Select, dataOutcome } from '@/lib/ui';
import { localDateKey } from '@/lib/calendarDay.js';
import { lifeModules, useLifeFeatures } from '../../hooks/useLifeFeatures.js';
import { useLifePlan } from '../../hooks/useLifePlan.js';
import { formatDate } from '../../lib/format.js';
import { books, blankEntry, exportBook, importBook } from './workbook.mjs';
import { PlanContextShape } from './PlanContextShape.jsx';
import './DirectionView.scss';

const Direction = createContext(null);
const empty = { entries: [], selected: 0 };
const href = id => lifeModules.find(item => item.id === id)?.href;
const dirty = all => Object.values(all).some(item => item.changed || item.unsaved);

export function DirectionProvider({ children }) {
  const [all, setAll] = useState({});
  const unsaved = dirty(all);
  useEffect(() => {
    if (!unsaved) return;
    const warn = event => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unsaved]);

  function patch(id, changes) {
    setAll(current => ({ ...current, [id]: { ...(current[id] || empty), ...changes } }));
  }
  return <Direction.Provider value={{ all, patch }}>{children}</Direction.Provider>;
}

export function useDirectionDirty() {
  return dirty(useContext(Direction)?.all ?? {});
}

export function useDirectionSearch(query = '') {
  const { enabled } = useLifeFeatures();
  const state = useContext(Direction);
  const needle = query.trim().toLowerCase();
  if (!state || !needle) return [];
  const matches = [];
  for (const [id, { entries }] of Object.entries(state.all)) {
    if (!enabled(id)) continue;
    for (const [index, [item]] of entries.entries()) {
      if (!Object.values(item).some(text => text.toLowerCase().includes(needle))) continue;
      matches.push({
        label: item.subject, detail: books[id].title, href: href(id),
        onSelect: () => state.patch(id, { selected: index, showDraft: false }),
      });
      if (matches.length === 10) return matches;
    }
  }
  return matches;
}

// Avoid a plan read altogether when none of the related sources is enabled.
function PlanContext({ sources, moduleId }) {
  const { plan, loading, error, refetch } = useLifePlan();
  const outcome = dataOutcome({ data: plan, loading, error });
  const rules = (plan?.qualities ?? []).flatMap(item => item.rules || []);
  const groups = {
    purpose: ['Purpose', [plan?.purpose?.statement]],
    beliefs: ['Beliefs', (plan?.beliefs ?? []).map(item => item.if && item.then && 'If ' + item.if + ', then ' + item.then)],
    values: ['Values', (plan?.values ?? []).map(item => item.name)],
    qualities: moduleId === 'practices'
      ? ['Personal rules', rules.map(item => item.trigger && item.action && 'When ' + item.trigger + ', ' + item.action)]
      : ['Qualities', (plan?.qualities ?? []).map(item => item.name)],
    goals: ['Goals', (plan?.goals ?? []).filter(goal => ['committed', 'ready', 'considered'].includes(goal.state)).map(goal => goal.name)],
  };
  return <section>
    <h3>From your plan</h3>
    <DataSlot componentId="PlanContext" regionId="PlanContext" name="your plan" outcome={outcome} placeholder={PlanContextShape} count={sources.length}
      refreshFailed={Boolean(plan && error)} onRetry={refetch}>
      {sources.map(id => {
        const [name, lines] = groups[id];
        return <div key={id}>
          <Link to={href(id)} className="life-action">{name}</Link>
          {lines.filter(Boolean).slice(0, 3).map((line, index) => <p key={index}>{line}</p>)}
        </div>;
      })}
    </DataSlot>
  </section>;
}

function EntryForm({ book, draft, edit, submit, cancel, revising }) {
  const bind = key => ({ value: draft[key], onChange: e => edit({ ...draft, [key]: e.target.value }) });
  return <form onSubmit={submit} className="life-direction__form">
    <label>{book.subject}
      <input className="ds-input" type="text" {...bind('subject')} required maxLength={250} />
    </label>
    {(book.stages || book.date || book.details) && <FieldRow min="10rem">
      {book.stages && <label>Status
        <Select density="compact" {...bind('stage')}>
          {book.stages.map(s => <option key={s}>{s}</option>)}
        </Select>
      </label>}
      {book.date && <label>{book.date}
        <input className="ds-input" type="date" {...bind('until')} min="0100-01-01" max="9999-12-31" required={book.dateRequired} />
      </label>}
      {Object.entries(book.details || {}).map(([key, label]) =>
        <label key={key}>{label}<input className="ds-input" type="text" maxLength={250} {...bind(key)} /></label>)}
    </FieldRow>}
    <label>{book.body}<span className="life-muted">{book.hint}</span>
      <textarea className="ds-input" rows={4} {...bind('body')} maxLength={20000} />
    </label>
    <label>{book.action}<textarea className="ds-input" rows={2} {...bind('action')} maxLength={10000} /></label>
    <div className="life-direction__row">
      <Button density="compact" type="submit" disabled={!draft.subject.trim()}>
        {revising ? 'Keep revision' : 'Add ' + book.noun}
      </Button>
      {cancel && <Button variant="plain" density="compact" onClick={cancel}>Cancel</Button>}
    </div>
  </form>;
}

function Snapshot({ book, row }) {
  const { enabled } = useLifeFeatures();
  const date = <time dateTime={row.date}>{formatDate(row.date)}</time>;
  return <article>
    <p className="life-muted">
      {enabled('timeline') ? <Link className="life-action" to={'/life/log/' + row.date}>{date}</Link> : date}
      {row.stage && ' · ' + row.stage}
    </p>
    <h3>{row.subject}</h3>
    {Object.entries(book.details || {}).map(([key, label]) =>
      row[key] && <p key={key}><strong>{label}</strong> {row[key]}</p>)}
    {row.until && <p>{book.date} {formatDate(row.until)}</p>}
    {row.body && <p>{row.body}</p>}
    {row.action && <><strong>{book.action}</strong><p>{row.action}</p></>}
  </article>;
}

function Workbook({ moduleId, state, patch }) {
  const { enabled } = useLifeFeatures();
  const book = books[moduleId];
  const { entries, draft, editing, selected, showDraft, changed, unsaved } = state;
  const versions = entries[selected];
  const composing = showDraft || !versions;
  const picker = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const sources = book.context.filter(enabled);
  const hasSidebar = entries.length > 0 || sources.length > 0 || enabled('review');

  function begin(index) {
    patch({ draft: index === null ? blankEntry(book) : entries[index][0], showDraft: true, editing: index });
    setNotice('');
    setError('');
  }

  function submit(event) {
    event.preventDefault();
    if (!draft?.subject.trim()) return;
    const row = { ...draft, subject: draft.subject.trim(), date: localDateKey() };
    const next = entries.slice();
    if (editing == null) next.unshift([row]);
    else next[editing] = [row, ...entries[editing]];
    patch({ entries: next, selected: editing ?? 0, draft: null, editing: null, showDraft: false, changed: false, unsaved: true });
    setNotice('Download a copy to keep your changes after you leave Life.');
  }

  function download() {
    const blob = new Blob([exportBook(moduleId, entries)], { type: 'text/markdown' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = moduleId + '-' + localDateKey() + '.md';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    patch({ unsaved: false });
    setNotice('Download requested. Open the file here to continue later.');
  }

  async function open(event) {
    const file = event.target.files[0];
    if (!file) return;
    event.target.value = '';
    setBusy(true);
    setNotice('');
    setError('');
    try {
      if (file.size > 16 * 1024 * 1024) throw new Error('Large file');
      const text = await file.text();
      // A read from another visit must never replace a newer draft.
      if (!picker.current) return;
      const restored = importBook(moduleId, text);
      patch({ entries: restored, selected: 0, showDraft: false, draft: null, editing: null, unsaved: false, changed: false });
      setNotice('Changes here leave the original file untouched. Download a copy to keep them.');
    } catch {
      setError('Choose a ' + book.title + ' Markdown file downloaded from Life, up to 16 MB.');
    } finally {
      setBusy(false);
    }
  }

  function close() {
    patch({ ...empty, draft: null, editing: null, showDraft: false, changed: false, unsaved: false });
    setError('');
    setNotice('');
  }

  return <div className="life-direction">
    <header>
      <h2>{book.title}</h2>
      <div className="life-direction__row">
        <input type="file" ref={picker} hidden aria-label="Choose a workbook" accept=".md,text/markdown" onChange={open} />
        <Button variant="plain" density="compact" wrapLabel={false} disabled={busy || changed || unsaved} onClick={() => picker.current.click()}>
          <IconFolderOpen size={18} aria-hidden />Open file
        </Button>
        {entries.length > 0 && <Button variant="plain" density="compact" wrapLabel={false} onClick={download} disabled={changed || busy}>
          <IconDownload size={18} aria-hidden />Download copy
        </Button>}
        {entries.length > 0 && !changed && !unsaved &&
          <Button variant="plain" density="compact" onClick={close} disabled={busy}>Close file</Button>}
      </div>
    </header>
    {error && <p role="alert">{error}</p>}
    <div className="life-direction__spread" data-aside={hasSidebar || undefined}>
      <div>
        {busy ? <p role="status">Reading file…</p> : composing ? (
          <EntryForm book={book} draft={draft || blankEntry(book)} revising={editing != null}
            edit={next => { setError(''); patch({ draft: next, changed: true }); }} submit={submit}
            cancel={(versions || changed) && (() => patch({ draft: null, showDraft: false, changed: false, editing: null }))} />
        ) : (
          <>
            <Snapshot book={book} row={versions[0]} />
            <div className="life-direction__row">
              {draft ? <Button density="compact" onClick={() => patch({ showDraft: true })}>Resume draft</Button> : <>
                <Button variant="plain" density="compact" onClick={() => begin(selected)}>Revise</Button>
                <Button variant="plain" density="compact" onClick={() => begin(null)}>New {book.noun}</Button>
              </>}
            </div>
            {versions.length > 1 && <details key={selected}>
              <summary>Earlier versions ({versions.length - 1})</summary>
              {versions.slice(1).map((row, i) => <Snapshot key={i} book={book} row={row} />)}
            </details>}
          </>
        )}
        <p className="life-direction__help life-muted" role="status">
          {changed ? 'This draft stays in the tab. Finish it to download a copy.' : notice ||
            'Download a copy before you reload, switch members or leave Life.'}
        </p>
      </div>
      {hasSidebar && <aside>
        {entries.length > 0 && <section className="life-direction__entries">
          <h3>In this file</h3>
          {entries.map(([row], i) => <Button key={i} density="compact" variant={!composing && i === selected ? 'secondary' : 'plain'}
            aria-current={!composing && i === selected ? 'true' : undefined}
            onClick={() => patch({ selected: i, showDraft: false })}>
            {row.subject} <small className="life-muted">{row.stage || formatDate(row.date)}</small>
          </Button>)}
        </section>}
        {enabled('review') && <Link className="life-action" to="/life/review">Start a reflection</Link>}
        {sources.length > 0 && <PlanContext sources={sources} moduleId={moduleId} />}
      </aside>}
    </div>
  </div>;
}

export function DirectionView({ moduleId }) {
  const state = useContext(Direction);
  return <Workbook key={moduleId} moduleId={moduleId} state={state.all[moduleId] ?? empty}
    patch={changes => state.patch(moduleId, changes)} />;
}
