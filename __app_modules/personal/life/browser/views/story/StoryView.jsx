import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import ReactMarkdown from 'react-markdown';
import { IconBooks, IconCheck, IconDownload, IconFilePlus, IconFolderOpen, IconPencil, IconSearch } from '@tabler/icons-react';
import { Button, FieldRow, Select } from '@/lib/ui';
import { localDateKey } from '@/lib/calendarDay.js';
import { formatDate } from '../../lib/format.js';
import { useLifeFeatures } from '../../hooks/useLifeFeatures.js';
import { buildAtlas, importStories, memoryFile, readStory, mentionsOf, volumeYears, storyCollection } from './archive.mjs';
import { StorySources, SourcesUsed, archiveSource } from './StorySources.jsx';
import { formatFor, visibleFormats, storyPeriod } from './storyFormats.js';
import { VolumeZero, emptyVolumeZero, matchesKey } from './VolumeZero.jsx';
import './StoryView.scss';

const StoryContext = createContext(null);
const StoryDirty = createContext(false);
function newDraft(kind = 'memory') {
  const day = localDateKey();
  return {
    ...storyPeriod(kind, day), browseDate: day, title: '', body: '', people: '', places: '', themes: '',
    sources: [], related: [], reflection: '', editing: false,
  };
}
const includes = (text, query) => text.toLowerCase().includes(query.trim().toLowerCase());

// Only the in-memory provider sees local file contents. Its lifetime is the
// current member's visit to Life, including trips to a day in Lifelog and back.
export function StoryProvider({ children }) {
  const [stories, setStories] = useState([]);
  const [selected, setSelected] = useState('');
  const [subject, setSubject] = useState('');
  const { enabled } = useLifeFeatures();
  const [draft, setDraft] = useState(() => newDraft(enabled('story-daily') ? 'daily' : 'memory'));
  const [collection, setCollection] = useState('');
  const [zero, setZero] = useState(emptyVolumeZero);
  const [fromZero, setFromZero] = useState(false);
  const [prompt, setPrompt] = useState('');
  const [section, setSection] = useState('');
  const [type, setType] = useState('');
  const [filter, setFilter] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const atlas = useMemo(() => buildAtlas(stories), [stories]);
  const dirty = !!(draft.title || draft.body || draft.people || draft.places || draft.themes || draft.reflection || draft.sources.length || draft.related.length);
  const unsaved = dirty || !!(zero.editor?.name || zero.editor?.body);
  useEffect(() => {
    if (!unsaved) return;
    const warn = event => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unsaved]);

  function select(path, group = '', backToZero = false) {
    setFromZero(backToZero);
    setCollection('');
    setSelected(path);
    setSection(group);
  }
  function volumeZero(key = '') {
    select('');
    setZero(previous => ({ ...previous, key }));
    setCollection('zero');
  }
  function add(items, stay = false) {
    setStories(previous => {
      const all = new Map(previous.map(item => [item.path, item]));
      for (const item of items) all.set(item.path, item);
      return [...all.values()];
    });
    if (!stay) select(items[0].path);
    setFilter('');
    setType('');
    setSubject('');
  }
  async function openFiles(files, stay) {
    if (!files.length || busy) return;
    setBusy(true);
    setNotice('');
    try {
      const { stories: items, skipped } = await importStories(files);
      if (items.length) add(items, stay);
      if (skipped) setNotice(`Opened ${items.length}. Skipped ${skipped} unreadable, unsupported or oversized files. Choose Markdown or YAML up to 2 MB each and 32 MB per selection.`);
    } finally {
      setBusy(false);
    }
  }
  function clear() {
    setStories([]);
    setZero(previous => ({ ...emptyVolumeZero, editor: previous.editor }));
    if (collection !== 'zero') select('');
    setSubject('');
    setFilter('');
    setType('');
    setNotice('');
  }
  return <StoryDirty.Provider value={unsaved}><StoryContext.Provider value={{
    zero, setZero, volumeZero, fromZero,
    stories, selected, select, collection, setCollection, subject, setSubject, atlas, draft, setDraft, dirty, prompt, setPrompt,
    section, setSection, filter, setFilter, type, setType, notice, busy, add, openFiles, clear,
  }}>{children}</StoryContext.Provider></StoryDirty.Provider>;
}

export function useStoryDirty() {
  return useContext(StoryDirty);
}

export function useRecentStory() {
  const { enabled } = useLifeFeatures();
  const state = useContext(StoryContext);
  if (!enabled('story') || !state) return null;
  if (state.dirty) return {
    label: state.draft.title.trim() || 'Continue writing', detail: 'Unfinished story',
    href: '/life/story', onSelect: () => state.select(''),
  };
  const story = state.stories.find(item => item.path === state.selected) ?? state.stories.at(-1);
  return story ? {
    label: story.title, detail: 'My Story', href: '/life/story', onSelect: () => state.select(story.path),
  } : null;
}

export function useStorySearch(query = '') {
  const { enabled } = useLifeFeatures();
  const state = useContext(StoryContext);
  if (!state || !query.trim()) return [];
  const results = [];
  if (enabled('story')) {
    for (const story of state.stories) {
      if (includes(story.title + ' ' + story.original, query)) {
        results.push({ label: story.title, detail: 'My Story', href: '/life/story', onSelect: () => state.select(story.path) });
      }
      if (results.length === 6) break;
    }
  }
  if (enabled('atlas')) {
    for (const item of state.atlas) {
      if (includes(item.name, query)) {
        results.push({ label: item.name, detail: item.type, href: '/life/atlas', onSelect: () => {
          state.setType('');
          state.setFilter('');
          state.setSubject(item.key);
        } });
      }
      if (results.length === 12) break;
    }
  }
  return results;
}

function LocalArchive({ stay = false }) {
  const { openFiles, clear, busy, notice, stories } = useContext(StoryContext);
  const picker = useRef(null);
  const directory = useRef(null);
  function open(event) {
    const files = [...event.target.files];
    event.target.value = '';
    openFiles(files, stay);
  }
  return <div className="life-story__files">
    <h3>Local archive</h3>
    <p className="life-muted">Open LifeArchive indexes, YAML or Markdown. Files close when you reload, leave Life or switch members.</p>
    <div className="life-story__actions">
      <Button variant="plain" density="compact" wrapLabel={false} disabled={busy} onClick={() => picker.current.click()}>
        <IconBooks size={18} aria-hidden />Open files
      </Button>
      <input aria-label="Choose archive files" ref={picker} hidden type="file" multiple accept=".md,.yaml,.yml" onChange={open} />
      <Button variant="plain" density="compact" wrapLabel={false} disabled={busy} onClick={() => directory.current.click()}>
        <IconFolderOpen size={18} aria-hidden />Open folder
      </Button>
      <input aria-label="Choose archive folder" ref={directory} hidden type="file" multiple webkitdirectory="" onChange={open} />
      {!!stories.length && <Button variant="plain" density="compact" disabled={busy} onClick={clear}>Close files</Button>}
    </div>
    <div role="status">{busy ? 'Reading local files…' : notice}</div>
  </div>;
}

function StoryDate({ value }) {
  const { enabled } = useLifeFeatures();
  const [from, to] = value.split('..');
  const day = date => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !formatDate(date)) return date;
    return enabled('timeline')
      ? <Link className="life-action" to={'/life/log/' + date}>{formatDate(date)}</Link>
      : <time dateTime={date}>{formatDate(date)}</time>;
  };
  const singleDay = /^\d{4}-\d{2}-\d{2}$/.test(value) && formatDate(value);
  return <span className="life-story__date">
    {day(from)}{to && <> – {day(to)}</>}
    {singleDay && enabled('photos') &&
      <Link className="life-action" state={{ date: value }} to="/life/log/photos">Photos that day</Link>}
  </span>;
}

function downloadFile(draft, stories) {
  const body = memoryFile(draft);
  const basename = draft.title.trim().replace(/[\\/:*?"<>|]/g, '-').slice(0, 100);
  let name = basename + '.md';
  let copy = 1;
  while (stories.some(story => story.path === name)) name = basename + ' (' + ++copy + ').md';
  const url = URL.createObjectURL(new Blob([body], { type: 'text/markdown;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return readStory(name, body);
}

function LinkedProfiles() {
  const { enabled } = useLifeFeatures();
  const { draft, setDraft, volumeZero } = useContext(StoryContext);
  if (!enabled('story-zero') || !draft.related.length) return null;
  return <section className="life-story__selected" aria-label="Linked profiles">
    <h4>From Volume Zero</h4>
    {draft.related.map(item => <div className="life-story__actions" key={item.key}>
      <Button variant="plain" density="compact" onClick={() => volumeZero(item.key)}>{item.name}</Button>
      <Button variant="plain" density="compact" aria-label={'Unlink ' + item.name} onClick={() =>
        setDraft({ ...draft, related: draft.related.filter(row => row.key !== item.key) })}>Unlink</Button>
    </div>)}
  </section>;
}

function Writer() {
  const { draft, setDraft, prompt, setPrompt, dirty, add, busy, stories } = useContext(StoryContext);
  const [removed, setRemoved] = useState(null);
  const { enabled } = useLifeFeatures();
  function clearDraft() {
    setRemoved(draft);
    setDraft(newDraft(enabled('story-daily') ? 'daily' : 'memory'));
  }
  const field = key => ({
    value: draft[key],
    onChange: event => setDraft({ ...draft, [key]: event.target.value }),
  });
  function download(event) {
    event.preventDefault();
    add([downloadFile(draft, stories)]);
    setDraft(newDraft(enabled('story-daily') ? 'daily' : 'memory'));
    setPrompt('');
  }
  if (!draft.editing) return <>
    <LinkedProfiles />
    <StorySources draft={draft} setDraft={setDraft} stories={stories} prompt={prompt} dirty={dirty} clearDraft={clearDraft} />
    {!dirty && removed && <Button variant="plain" density="compact" onClick={() => {
      setDraft(removed);
      setRemoved(null);
    }}>Undo clear</Button>}
  </>;
  return <form onSubmit={download} className="life-story__writer">
    <div className="life-story__actions">
      <h3>{prompt ? 'Reflection' : formatFor(draft.kind).name}</h3>
      <Button variant="plain" density="compact" onClick={() => setDraft({ ...draft, editing: false })}>Choose sources</Button>
    </div>
    {prompt && <p className="life-muted">{prompt}</p>}
    <label>Title<input className="ds-input" required maxLength={200} {...field('title')} /></label>
    <FieldRow min="11rem" className="life-story__period">
      <label>{draft.endDate ? 'From' : 'Date'}<input className="ds-input" type="date" {...field('date')} /></label>
      {!['daily','milestone','memory'].includes(draft.kind) && <label>Through<input className="ds-input" type="date" min={draft.date} {...field('endDate')} /></label>}
    </FieldRow>
    <label>Your story<textarea className="ds-input" required rows={7} {...field('body')} /></label>
    <details>
      <summary>{draft.reflection ? 'Edit reflection' : 'Add a reflection'}</summary>
      <label>What does this mean to you now?<textarea className="ds-input" rows={3} {...field('reflection')} /></label>
    </details>
    <details>
      <summary>People, places and themes</summary>
      <p className="life-muted">Separate names with commas.</p>
      <FieldRow>
        <label>People<input className="ds-input" {...field('people')} /></label>
        <label>Places<input className="ds-input" {...field('places')} /></label>
        <label>Themes<input className="ds-input" {...field('themes')} /></label>
      </FieldRow>
    </details>
    <div className="life-story__actions">
      <Button density="compact" wrapLabel={false} type="submit" disabled={!draft.body.trim() || !draft.title.trim() || busy}>
        <IconDownload size={18} aria-hidden />Download story
      </Button>
      {dirty && <Button variant="plain" density="compact" onClick={clearDraft}>Clear draft</Button>}
      <span className="life-muted">Save as Markdown to keep a copy beyond this visit.</span>
    </div>
    <LinkedProfiles />
    <SourcesUsed sources={draft.sources} />
  </form>;
}

function Shelf({ items, heading = 'Open stories' }) {
  const { selected, select } = useContext(StoryContext);
  const [query, setQuery] = useState('');
  const filtered = items.filter(item => includes(item.title, query));
  return <div className="life-story__shelf">
    <h3>{heading}</h3>
    {items.length > 5 && <input className="ds-input" type="search" placeholder="Filter titles" aria-label="Filter titles"
      value={query} onChange={event => setQuery(event.target.value)} />}
    {!filtered.length && <p className="life-muted">No matching titles. Try another name.</p>}
    <div className="life-story__list">
      {filtered.map(item => <Button variant="plain" density="compact" wrapLabel={false} key={item.path} className="life-story__row"
        aria-current={selected === item.path || undefined} onClick={() => select(item.path, item.section)}>
        <span>{selected === item.path && <IconCheck size={16} aria-hidden />} {item.title}</span>
        {item.dates && <span className="life-muted">{item.dates}</span>}
      </Button>)}
    </div>
  </div>;
}

function Reader({ story, onSelectSource }) {
  const { enabled } = useLifeFeatures();
  const { stories, select, setSubject, setFilter, setType, section, setSection, volumeZero } = useContext(StoryContext);
  const years = useMemo(() => volumeYears(story, stories), [story, stories]);
  const group = story.sections.find(s => s.name === section) ?? story.sections[0];
  const markdown = story.markdown.startsWith('# ' + story.title + '\n')
    ? story.markdown.slice(story.title.length + 3).trimStart() : story.markdown;
  const companion = story.narrative && stories.find(item => item.path === story.path.replace(/[^/]+$/, () => story.narrative));
  return <article className="life-story__reader">
    <h3>{story.title}</h3>
    {story.dates && <StoryDate value={story.dates} />}
    {story.subtitle && <p>{story.subtitle}</p>}
    {enabled('story-zero') && story.subjects.length > 0 && <details>
      <summary>In Volume Zero</summary>
      <div className="life-story__actions">
        {story.subjects.map(item => <Button variant="plain" density="compact" key={item.key}
          onClick={() => volumeZero(item.key)}>{item.name}</Button>)}
      </div>
    </details>}
    {enabled('atlas') && story.subjects.length > 0 && <details>
      <summary>Explore {story.subjects.length} connections in Atlas</summary>
      <div className="life-story__actions">
        {story.subjects.map(item => <Link key={item.key} to="/life/atlas" className="life-action"
          onClick={() => { setType(''); setFilter(''); setSubject(item.key); }}>{item.name}</Link>)}
      </div>
    </details>}
    {companion?.markdown && <details><summary>Read the narrative</summary><Prose body={companion.markdown} /></details>}
    {years.map(({ year, annual, weeklies }) => <details key={year}>
      <summary>{year}{weeklies.length ? ` (${weeklies.length} weekly accounts)` : ''}</summary>
      <div className="life-story__list">
        {annual && <Button variant="plain" density="compact" wrapLabel={false} className="life-story__row" onClick={() => select(annual.path)}>Read {annual.title}</Button>}
        {weeklies.map(item => <Button variant="plain" density="compact" wrapLabel={false} className="life-story__row" key={item.path} onClick={() => select(item.path)}>{item.title}</Button>)}
      </div>
    </details>)}
    {markdown && <Prose body={markdown} />}
    {story.reflection && <section className="life-story__entry"><h4>Reflection</h4><p>{story.reflection}</p></section>}
    <SourcesUsed sources={story.sources} stories={stories} open={select} />
    {group && <>
      {story.sections.length > 1 && <Select density="compact" aria-label="Story section" value={group.name} onChange={event => setSection(event.target.value)}>
        {story.sections.map(s => <option key={s.name} value={s.name}>{s.name} ({s.entries.length})</option>)}
      </Select>}
      {group.entries.map((item, index) => <section key={index} className="life-story__entry">
        <h4>{item.title}</h4>
        {item.date && <StoryDate value={item.date} />}
        {item.text && <p>{item.text}</p>}
        {item.quote.length > 0 && <blockquote>{item.quote.map((line, i) => <p key={i}>{line}</p>)}</blockquote>}
        {item.source && <small className="life-muted">{item.source}</small>}
        <div><Button variant="plain" density="compact" onClick={() => onSelectSource({
          ...archiveSource(story), key: JSON.stringify([story.path, group.name, index]),
          label: [story.title, item.title || group.name].join(' · '), date: item.date || story.dates,
          text: [item.text, ...item.quote].filter(Boolean).join('\n') || item.title,
        })}>Use this passage</Button></div>
      </section>)}
    </>}
    {!story.markdown && (group ? <details><summary>Original file</summary><pre>{story.original}</pre></details> : <pre>{story.original}</pre>)}
  </article>;
}

// Render text and formatting only. Untrusted links and images in local Markdown
// must never trigger requests or send the contents of someone's archive away.
function Prose({ body }) {
  return <div className="life-story__prose">
    <ReactMarkdown skipHtml components={{ a: ({ children }) => <span>{children}</span>, img: ({ alt }) => <span>{alt}</span> }}>{body}</ReactMarkdown>
  </div>;
}

function Collections({ formats, current, choose }) {
  const { enabled } = useLifeFeatures();
  const groups = ['By time', 'By story'].map(name => ({ name, items: formats.filter(item => item.group === name) }))
    .filter(group => group.items.length);
  const button = (value, text) => <Button variant="plain" density="compact" wrapLabel={false} key={value} className="life-story__row"
    aria-current={current === value || undefined} onClick={() => choose(value)}>
    {text}{current === value && <IconCheck size={16} aria-hidden />}
  </Button>;
  return <aside className="life-story__collections" aria-label="Story collections">
    <div className="life-story__picker">
      <Select density="compact" aria-label="Story collection" value={current} onChange={event => choose(event.target.value)}>
        <option value="">Current chapter</option>
        {enabled('story-zero') && <option value="zero">Volume Zero</option>}
        {groups.map(({ name, items }) => <optgroup key={name} label={name}>
          {items.map(item => <option key={item.kind} value={item.kind}>{item.label}</option>)}
        </optgroup>)}
      </Select>
    </div>
    <div className="life-story__rail">
      {button('', 'Current chapter')}
      {enabled('story-zero') && button('zero', 'Volume Zero')}
      {groups.map(({ name, items }) => <div key={name}>
        <h4>{name}</h4>
        {items.map(item => button(item.kind, item.label))}
      </div>)}
    </div>
  </aside>;
}

function Collection({ format }) {
  const { stories, draft, setDraft, dirty, select, setPrompt } = useContext(StoryContext);
  const items = storyCollection(stories, format.kind);
  function start() {
    setDraft(newDraft(format.kind));
    setPrompt('');
    select('');
  }
  return <section className="life-story__collection">
    {items.length ? <Shelf items={items} heading={format.label}/> : <>
      <h3>{format.label}</h3>
      <p className="life-muted">Open a file or folder to revisit {format.label.toLowerCase()} here.</p>
    </>}
    <p>{format.prompt}</p>
    {dirty ? <>
      <Button variant="plain" density="compact" onClick={() => select('')}>Continue {draft.title || 'current chapter'}</Button>
      <p className="life-muted">Download or clear your current draft before starting another.</p>
    </> : <Button density="compact" onClick={start}>New {format.name.toLowerCase()}</Button>}
  </section>;
}

export function StoryView() {
  const { enabled } = useLifeFeatures();
  const { stories, selected, select, collection, setCollection, draft, dirty, setDraft, setPrompt,
    fromZero, zero, setZero, volumeZero, atlas, add, busy } = useContext(StoryContext);
  const showZero = enabled('story-zero') && collection === 'zero';
  const formats = visibleFormats(enabled);
  const active = formats.find(item => item.kind === collection);
  const { pathname, state } = useLocation();
  const navigate = useNavigate();
  useEffect(() => {
    if (!state?.compose && !state?.prompt) return;
    select('');
    if (!dirty) {
      const initial = newDraft();
      if (typeof state.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(state.date) && formatDate(state.date)) initial.date = initial.browseDate = state.date;
      setDraft(initial);
      setPrompt(typeof state.prompt === 'string' ? state.prompt : '');
    }
    // Consume a one-time shortcut. Back from a dated entry must return to
    // that entry, even if the page first opened through a capture action.
    navigate(pathname, { replace: true, state: null });
  }, [pathname, state, navigate, dirty, select, setDraft, setPrompt]);
  const story = !active && !showZero && stories.find(item => item.path === selected);
  const earlier = stories.filter(item => !item.reference && item.kind === 'volume');
  const others = stories.filter(item => item.reference ? !enabled('story-zero') : item.kind !== 'volume');
  const content = useRef(null);
  const screen = showZero ? 'zero:' + (zero.editor ? 'edit' : zero.key)
    : active?.kind || selected || (draft.editing ? 'editor' : 'sources');
  const previousScreen = useRef(screen);
  useLayoutEffect(() => {
    if (previousScreen.current === screen) return;
    previousScreen.current = screen;
    content.current.focus({ preventScroll: true });
    const top = content.current.getBoundingClientRect().top;
    const scrollTop = content.current.closest('main')?.getBoundingClientRect().top ?? 0;
    if (top < scrollTop || top >= window.innerHeight) content.current.scrollIntoView?.({ block: 'start' });
  }, [screen]);
  function useSource(source) {
    if (!draft.sources.some(item => item.key === source.key)) setDraft({ ...draft, sources: [...draft.sources, source], editing: false });
    select('');
  }
  function editCopy() {
    const names = type => story.subjects.filter(item => item.type === type).map(s => s.name).join(', ');
    const [start, end] = story.dates.split('..');
    setDraft({
      ...newDraft(story.kind), editing: true, related: story.related, sources: story.sources.map((item, i) => ({ ...item, key: 'ref:' + i })),
      title: story.title, body: story.markdown, reflection: story.reflection,
      date: formatDate(start) ? start : '', endDate: formatDate(end) ? end : '', browseDate: formatDate(end) ? end : start,
      people: names('People'), places: names('Places'), themes: names('Themes'),
    });
    setPrompt('');
    select('');
  }
  return <div className="life-story">
    <header>
      <h2>My Story</h2>
      {story && <div className="life-story__actions">
        {fromZero && enabled('story-zero') && <Button variant="plain" density="compact"
          onClick={() => volumeZero(zero.key)}>Back to Volume Zero</Button>}
        <Button variant="plain" density="compact" onClick={() => useSource(archiveSource(story))}>Use as a source</Button>
        {story.markdown && !story.reference && !dirty && <Button variant="plain" density="compact" onClick={editCopy}>Edit a copy</Button>}
        <Button variant="plain" density="compact" wrapLabel={false} onClick={() => select('')}>
          <IconPencil size={18} aria-hidden />{dirty ? 'Resume writing' : 'Back to current chapter'}
        </Button>
      </div>}
    </header>
    <div className="life-story__workspace">
      <Collections formats={formats} current={showZero ? 'zero' : active?.kind || (story && formats.find(f => f.kind === story.kind)?.kind) || ''}
        choose={value => { select(''); setCollection(value); }} />
      <div className="life-story__layout">
        <div className="life-story__content" tabIndex={-1} ref={content}>
          {showZero ? <VolumeZero atlas={atlas} state={zero} setState={setZero} busy={busy}
            openStory={(path, group) => select(path, group, true)} related={draft.related}
            link={item => setDraft({ ...draft, related: [...draft.related, item] })}
            save={profile => {
              add([downloadFile(profile, stories)], true);
              setZero({ ...emptyVolumeZero, key: profile.reference.key });
            }} />
            : active ? <Collection format={active} /> : story ? <Reader key={selected} story={story} onSelectSource={useSource} /> : <Writer />}
        </div>
        <aside>
          {!showZero && !active && !!earlier.length && <Shelf items={earlier} heading="Earlier chapters" />}
          {!showZero && !active && !!others.length && <Shelf items={others} />}
          <LocalArchive stay={showZero} />
          {enabled('atlas') && <Link to="/life/atlas" className="life-action">Explore Atlas</Link>}
        </aside>
      </div>
    </div>
  </div>;
}

function Mentions({ story, subject }) {
  const mentions = mentionsOf(story, subject);
  if (!mentions.length) return null;
  return <ul className="life-story__mentions">
    {mentions.map((mention, i) => <li key={i}>
      {mention.title !== subject.name && <strong>{mention.title}</strong>}
      {mention.date && <StoryDate value={mention.date} />}
      {mention.text && <p>{mention.text}</p>}
      {mention.source && <small className="life-muted">{mention.source}</small>}
    </li>)}
  </ul>;
}

export function AtlasView() {
  const { enabled } = useLifeFeatures();
  const { atlas, stories, subject, setSubject, select, filter, setFilter, type, setType, volumeZero } = useContext(StoryContext);
  const matches = atlas.filter(item => (!type || item.type === type) && includes(item.name, filter));
  const current = matches.find(item => matchesKey(item, subject)) ?? matches[0];
  return <div className="life-story">
    <header><h2>Atlas</h2>
      {enabled('story') && <Link to="/life/story" className="life-action"><IconFilePlus size={18} aria-hidden />My Story</Link>}
    </header>
    {!atlas.length ? <div className="life-story__intro">
      <h3>{stories.length ? 'No subjects found in these files' : 'Find connections across your stories'}</h3>
      <p className="life-muted">{stories.length
        ? 'Choose an index with people, places, threads or themes.'
        : 'Open a volume or a folder of stories to follow a person, place or theme through different years.'}</p>
    </div> : <>
      <FieldRow className="life-story__filters">
        <label className="life-story__search"><IconSearch size={18} aria-hidden />
          <input className="ds-input" type="search" aria-label="Search Atlas" placeholder="Search Atlas" value={filter}
            onChange={event => setFilter(event.target.value)} />
        </label>
        <Select aria-label="Subject type" density="compact" value={type} onChange={event => setType(event.target.value)}>
          <option value="">All subjects</option>
          {[...new Set(atlas.map(item => item.type))].map(t => <option key={t}>{t}</option>)}
        </Select>
      </FieldRow>
      {!current ? <p>No matches. <Button variant="plain" density="compact" onClick={() => { setFilter(''); setType(''); }}>Clear filters</Button></p>
        : <div className="life-story__layout life-story__atlas">
          <div className="life-story__list">
            {matches.map(item => <Button variant="plain" density="compact" wrapLabel={false} key={item.key} className="life-story__row"
              aria-current={item === current || undefined} onClick={() => setSubject(item.key)}>
              <span>{item === current && <IconCheck size={16} aria-hidden />} {item.name}</span>
              <span className="life-muted">{item.type}</span>
            </Button>)}
          </div>
          <article>
            <h3>{current.name}</h3>
            {enabled('story') && enabled('story-zero') && <Link to="/life/story" className="life-action"
              onClick={() => volumeZero(current.key)}>Open in Volume Zero</Link>}
            {current.stories.map(item => <section className="life-story__entry" key={item.path}>
              {enabled('story')
                ? <Link to="/life/story" className="life-action" onClick={() => select(item.path)}>{item.title}</Link>
                : <h4>{item.title}</h4>}
              {item.dates && <StoryDate value={item.dates} />}
              {item.subtitle && <p>{item.subtitle}</p>}
              <Mentions story={item} subject={current} />
            </section>)}
          </article>
        </div>}
    </>}
    <LocalArchive />
  </div>;
}
