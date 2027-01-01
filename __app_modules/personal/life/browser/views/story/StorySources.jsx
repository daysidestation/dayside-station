import { useState, useSyncExternalStore } from 'react';
import { Link } from 'react-router-dom';
import { IconCheck } from '@tabler/icons-react';
import { Button, DataSlot, dataOutcome, FieldRow, Select } from '@/lib/ui';
import { getUser, subscribeToken } from '@/lib/auth.js';
import { addCalendarDays, localDateKey } from '@/lib/calendarDay.js';
import { useLifeUsername } from '../../hooks/useLifeUser.js';
import { useLifeFeatures } from '../../hooks/useLifeFeatures.js';
import { formatDate, formatDateRange } from '../../lib/format.js';
import { useLogActivity } from '../log/shared/useLogActivity.js';
import { sourceLabel } from '../log/shared/SourceIcon.jsx';
import { formatFor, visibleFormats, storyPeriod } from './storyFormats.js';
import { PhotoSources, JournalSources } from './StoryMedia.jsx';
import { StoryDistiller } from './StoryDistiller.jsx';
import { ReviewSources } from './ReviewSources.jsx';
import { LogSourcesShape } from './StoryShapes.jsx';
import { VoiceMemo } from './VoiceMemo.jsx';

const account = () => getUser()?.sub ?? null;
const validDay = value => /^\d{4}-\d{2}-\d{2}$/.test(value) && formatDate(value);

function LogSources({ date, weekly, renderItems, openDate }) {
  const start = addCalendarDays(date, -6);
  const { loading, error, refetch, days, hasResult } = useLogActivity({ start, end: date });
  const known = hasResult ?? (!loading && !error);
  const outcome = dataOutcome({ data: known ? days : null, error, loading });
  const range = Object.keys(days).filter(day => day >= start && day <= date).sort().reverse();
  const items = (weekly ? range : [date]).flatMap(day =>
    (days[day]?.summaries ?? []).flatMap(({ source, text }, index) => typeof text === 'string' && text.trim()
      ? [{ key: 'log:' + day + ':' + source + ':' + index, kind: 'log', date: day, label: sourceLabel(source), text }] : []));
  // A compact look back, based on the same read. A date with a personal
  // account or several different sources is a useful place to begin.
  const nearby = weekly ? [] : range.filter(day => day !== date).flatMap(day => {
    const sources = [...new Set((days[day]?.summaries ?? []).filter(row => row.text).map(row => row.source))];
    const journal = sources.includes('journalist');
    return journal || sources.length > 1 ? [{ day, journal, sources }] : [];
  }).sort((a, b) => Number(b.journal) - Number(a.journal) || b.sources.length - a.sources.length).slice(0, 3);
  return <DataSlot componentId="LogSources" regionId="LogSourcesShapeweeklyweekly" name="Lifelog" outcome={outcome}
    placeholder={() => <LogSourcesShape weekly={weekly} />} onRetry={refetch}
    refreshFailed={known && !!error}>
    {items.length ? renderItems(items) : <p className="life-muted">No summaries for {weekly ? 'this week' : 'this day'}. Try another date or source.</p>}
    <Link className="life-action" state={{ fromLife: 'My Story' }} to={'/life/log/' + date}>Open {formatDate(date)} in Lifelog</Link>
    {nearby.length > 0 && <section className="life-story__nearby">
      <h4>Other days to revisit</h4>
      {nearby.map(({ day, sources }) => <Button variant="plain" density="compact" wrapLabel={false} className="life-story__row" key={day} onClick={() => openDate(day)}>
        {formatDate(day, { weekday: 'short', month: 'short', day: 'numeric' })}
        <span>{sources.map(sourceLabel).join(', ')}</span>
      </Button>)}
    </section>}
  </DataSlot>;
}

export function archiveSource(story) {
  return { key: 'archive:' + story.path, kind: 'archive', path: story.path, label: story.title,
    date: story.dates, text: story.markdown || story.subtitle };
}

function ArchiveSources({ stories, renderItems }) {
  const [query, setQuery] = useState('');
  const matches = stories.filter(story => (story.title + ' ' + story.dates).toLowerCase().includes(query.trim().toLowerCase()));
  return <>
    {stories.length > 5 && <input className="ds-input" type="search" aria-label="Find a story" placeholder="Title or date" value={query} onChange={e => setQuery(e.target.value)} />}
    {matches.length ? renderItems(matches.map(archiveSource)) : <p>No matching stories.</p>}
  </>;
}

function SourceChoice({ item, checked, toggle }) {
  return <label className="life-story__choice">
    <input type="checkbox" checked={checked} onChange={() => toggle(item)} />
    {item.thumbnail && <img src={item.thumbnail} loading="lazy" alt="" />}
    <span><strong>{item.label}</strong>{item.date && <small className="life-muted">{validDay(item.date) || item.date}</small>}
      {item.text && <span className="life-story__excerpt">{item.text.length > 420 ? item.text.slice(0, 420) + '…' : item.text}</span>}
    </span>
  </label>;
}

export function SourcesUsed({ sources, remove, open, stories = [] }) {
  const { enabled } = useLifeFeatures();
  if (!sources.length) return null;
  return <section aria-label="Selected sources" className="life-story__selected">
    <h4>{sources.length === 1 ? '1 source' : sources.length + ' sources'}</h4>
    {sources.map((item, index) => {
      const name = item.label + (item.date ? ' · ' + (validDay(item.date) || item.date) : '');
      const target = validDay(item.date) && (
        item.kind === 'photo' && enabled('photos') ? '/life/log/photos'
        : item.kind === 'journal' && enabled('journal') ? '/life/log/journal'
        : item.kind === 'log' && enabled('timeline') ? '/life/log/' + item.date : '');
      const local = open && item.kind === 'archive' && stories.some(s => s.path === item.path);
      return <div key={item.key || index} className="life-story__citation">
        {local ? <Button variant="plain" density="compact" onClick={() => open(item.path)}>{name}</Button>
          : target ? <Link className="life-action" to={target} state={{ date: item.date, fromLife: 'My Story' }}>{name}</Link> : <span>{name}</span>}
        {remove && <Button variant="plain" density="compact" aria-label={'Remove ' + name} onClick={() => remove(item)}>Remove</Button>}
        {item.text && <details><summary>Read excerpt</summary><p>{item.text}</p></details>}
      </div>;
    })}
  </section>;
}

// Use bounded windows even when assembling a volume. The browsing date can
// move freely once the author has chosen the first source for the account.
export function StorySources({ draft, setDraft, stories, prompt, dirty, clearDraft }) {
  const { enabled } = useLifeFeatures();
  const member = useLifeUsername();
  const signedIn = useSyncExternalStore(subscribeToken, account);
  const own = member && member === signedIn;
  const formats = visibleFormats(enabled);
  const { sources, kind } = draft;
  const format = formatFor(kind);
  const date = draft.browseDate ?? (draft.endDate || draft.date || localDateKey());
  const [mode, setMode] = useState('');
  const options = [
    enabled('timeline') && member && ['log', 'Lifelog'],
    enabled('journal') && own && ['journal', 'Journal'],
    enabled('photos') && own && ['photo', 'Photos'],
    enabled('review') && own && ['review', 'Reflections'],
    !!stories.length && ['archive', 'Open stories'],
  ].filter(Boolean);
  const preferred = ['year','volume','thread'].includes(kind) && stories.length
    ? 'archive' : options.find(([id]) => id !== 'review')?.[0];
  const current = options.some(([id]) => id === mode) ? mode : preferred;

  function changeWindow(nextKind, day) {
    const updates = { kind: nextKind, browseDate: day };
    if (validDay(day) && (!dirty || nextKind !== kind)) {
      Object.assign(updates, storyPeriod(nextKind, day));
    }
    setDraft(previous => ({ ...previous, ...updates }));
  }
  function toggle(item) {
    setDraft(previous => {
      const next = previous.sources.some(s => s.key === item.key)
        ? previous.sources.filter(s => s.key !== item.key) : [...previous.sources, item];
      return { ...previous, sources: next };
    });
  }
  function renderItems(items) {
    return <div className="life-story__suggestions">{items.map(item =>
      <SourceChoice key={item.key} item={item} checked={sources.some(s => s.key === item.key)} toggle={toggle} />)}</div>;
  }
  function edit(text = '') {
    const period = draft.endDate ? formatDateRange(draft.date, draft.endDate) : formatDate(draft.date);
    const body = [draft.body, text].filter(Boolean).join('\n\n');
    setDraft({ ...draft, editing: true, body, title: draft.title || (body && period ? format.name + ' · ' + period : '') });
  }
  const weekly = kind === 'weekly' && current === 'log';
  return <div className="life-story__gather">
    <FieldRow min="11rem" className="life-story__period">
      {formats.some(item => item.kind === kind) && formats.length > 1 ? <label>Format<Select density="compact" value={kind} onChange={e => {
        setMode('');
        changeWindow(e.target.value, date);
      }}>{formats.map(item => <option value={item.kind} key={item.kind}>{item.name}</option>)}</Select></label> : <h3>{format.name}</h3>}
      {current && !['archive','review'].includes(current) && <label>{weekly ? 'Week ending' : 'Source date'}
        <input className="ds-input" type="date" value={date} onChange={event => changeWindow(kind, event.target.value)} /></label>}
    </FieldRow>
    <h3>{prompt || format.prompt}</h3>
    {dirty && date && date !== (draft.endDate || draft.date) && <p className="life-muted">
      Adding to {draft.title || (draft.endDate ? formatDateRange(draft.date, draft.endDate) : formatDate(draft.date)) || 'your draft'}
    </p>}
    {(options.length > 1 || options[0]?.[0] === 'review') && <div className="life-story__tabs" role="group" aria-label="Gather from">
      {options.map(([id, label]) => <Button variant="plain" density="compact" wrapLabel={false} key={id}
        aria-pressed={current === id} onClick={() => setMode(id)}>
        {current === id && <IconCheck size={16} aria-hidden />}{label}
      </Button>)}
    </div>}
    {current === 'review' ? <ReviewSources renderItems={renderItems} />
      : current === 'archive' ? <ArchiveSources stories={stories} renderItems={renderItems} />
      : current && validDay(date) ? <div key={current + date + weekly}>
        {current === 'log' && <LogSources date={date} weekly={weekly} renderItems={renderItems} openDate={day => changeWindow(kind, day)} />}
        {current === 'journal' && <JournalSources date={date} renderItems={renderItems} />}
        {current === 'photo' && <PhotoSources date={date} renderItems={renderItems} />}
      </div> : current ? <p>Choose a date to see records.</p> : <p>Open earlier stories to draw on them here.</p>}
    {enabled('story-voice') && <VoiceMemo onMemo={text => toggle({
      key: 'voice:' + Date.now(), kind: 'voice', label: 'Voice memo', date: date || localDateKey(), text,
    })} />}
    <SourcesUsed sources={sources} remove={toggle} />
    {sources.length > 0 && <p className="life-muted">Selections stay in this tab. Save your finished story as Markdown.</p>}
    <div className="life-story__actions">
      {own && enabled('story-ai') && !draft.body && <StoryDistiller sources={sources} kind={kind} onUse={edit} />}
      {sources.length > 0 && !draft.body && <Button variant="plain" density="compact" onClick={() =>
        edit(sources.map(item => [item.label, item.text].filter(Boolean).join('\n')).join('\n\n'))}>Start with excerpts</Button>}
      <Button variant="plain" density="compact" onClick={() => edit()}>{draft.body || draft.title ? 'Back to draft' : 'Write in my own words'}</Button>
      {dirty && <Button variant="plain" density="compact" onClick={clearDraft}>Clear draft</Button>}
    </div>
  </div>;
}
