import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import ReactMarkdown from 'react-markdown';
import { IconBooks, IconDownload, IconFilePlus, IconFolderOpen, IconPencil, IconSearch } from '@tabler/icons-react';
import { Button, Select } from '@/lib/ui';
import { localDateKey } from '@/lib/calendarDay.js';
import { formatDate } from '../../lib/format.js';
import { useLifeFeatures } from '../../hooks/useLifeFeatures.js';
import { buildAtlas, importStories, memoryFile, readStory, mentionsOf, volumeYears } from './archive.mjs';
import './StoryView.scss';

const StoryContext = createContext(null);
const StoryDirty = createContext(false);
const newDraft = () => ({ title: '', date: localDateKey(), body: '', people: '', places: '', themes: '' });
const includes = (text, query) => text.toLowerCase().includes(query.trim().toLowerCase());

// Only the in-memory provider sees local file contents. Its lifetime is the
// current member's visit to Life, including trips to a day in Lifelog and back.
export function StoryProvider({ children }) {
  const [stories, setStories] = useState([]);
  const [selected, setSelected] = useState('');
  const [subject, setSubject] = useState('');
  const [draft, setDraft] = useState(newDraft);
  const [prompt, setPrompt] = useState('');
  const [section, setSection] = useState('');
  const [type, setType] = useState('');
  const [filter, setFilter] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const atlas = useMemo(() => buildAtlas(stories), [stories]);
  const dirty = !!(draft.title || draft.body || draft.people || draft.places || draft.themes);
  useEffect(() => {
    if (!dirty) return;
    const warn = event => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  function select(path) {
    setSelected(path);
    setSection('');
  }
  function add(items) {
    setStories(previous => {
      const all = new Map(previous.map(item => [item.path, item]));
      for (const item of items) all.set(item.path, item);
      return [...all.values()];
    });
    select(items[0].path);
    setFilter('');
    setType('');
    setSubject('');
  }
  async function openFiles(files) {
    if (!files.length || busy) return;
    setBusy(true);
    setNotice('');
    try {
      const { stories: items, skipped } = await importStories(files);
      if (items.length) add(items);
      if (skipped) setNotice(`Opened ${items.length}. Skipped ${skipped} unreadable, unsupported or oversized files. Choose Markdown or YAML up to 2 MB each and 32 MB per selection.`);
    } finally {
      setBusy(false);
    }
  }
  function clear() {
    setStories([]);
    select('');
    setSubject('');
    setFilter('');
    setType('');
    setNotice('');
  }
  return <StoryDirty.Provider value={dirty}><StoryContext.Provider value={{
    stories, selected, select, subject, setSubject, atlas, draft, setDraft, dirty, prompt, setPrompt,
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

function LocalArchive() {
  const { openFiles, clear, busy, notice, stories } = useContext(StoryContext);
  const picker = useRef(null);
  const directory = useRef(null);
  function open(event) {
    const files = [...event.target.files];
    event.target.value = '';
    openFiles(files);
  }
  return <div className="life-story__files">
    <h3>Local archive</h3>
    <p className="life-muted">Open LifeArchive indexes, YAML or Markdown. Files stay in this tab until you reload, leave Life or switch members.</p>
    <div className="life-story__actions">
      <Button bare className="life-action" disabled={busy} onClick={() => picker.current.click()}>
        <IconBooks size={18} aria-hidden />Open files
      </Button>
      <input aria-label="Choose archive files" ref={picker} hidden type="file" multiple accept=".md,.yaml,.yml" onChange={open} />
      <Button bare className="life-action" disabled={busy} onClick={() => directory.current.click()}>
        <IconFolderOpen size={18} aria-hidden />Open folder
      </Button>
      <input aria-label="Choose archive folder" ref={directory} hidden type="file" multiple webkitdirectory="" onChange={open} />
      {!!stories.length && <Button bare className="life-action" disabled={busy} onClick={clear}>Close files</Button>}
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

function Writer() {
  const { draft, setDraft, prompt, setPrompt, dirty, add, busy, stories } = useContext(StoryContext);
  const [removed, setRemoved] = useState(null);
  const field = key => ({
    value: draft[key],
    onChange: event => setDraft({ ...draft, [key]: event.target.value }),
  });
  function download(event) {
    event.preventDefault();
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
    add([readStory(name, body)]);
    setDraft(newDraft());
    setPrompt('');
  }
  return <form onSubmit={download} className="life-story__writer">
    <div>
      <h3>{prompt ? 'Write a reflection' : 'Write a memory'}</h3>
      {prompt && <p className="life-muted">{prompt}</p>}
    </div>
    <div className="life-story__fields">
      <label>Title<input required maxLength={200} placeholder={prompt ? 'Name this reflection' : 'Name this memory'} {...field('title')} /></label>
      <label>{prompt ? 'Date' : 'When it happened'}<input type="date" {...field('date')} /></label>
    </div>
    <label>Your story<textarea required rows={7} placeholder={prompt ? 'Write in your own words' : 'What do you remember about that day?'} {...field('body')} /></label>
    <details>
      <summary>People, places and themes</summary>
      <p className="life-muted">Separate names with commas.</p>
      <div className="life-story__fields">
        <label>People<input {...field('people')} /></label>
        <label>Places<input {...field('places')} /></label>
        <label>Themes<input {...field('themes')} /></label>
      </div>
    </details>
    <div className="life-story__actions">
      <Button bare type="submit" className="life-primary" disabled={!draft.body.trim() || !draft.title.trim() || busy}>
        <IconDownload size={18} aria-hidden />Download story
      </Button>
      {dirty && <Button bare className="life-action" onClick={() => {
        setRemoved(draft);
        setDraft(newDraft());
      }}>Clear draft</Button>}
      {!dirty && removed && <Button bare className="life-action" onClick={() => {
        setDraft(removed);
        setRemoved(null);
      }}>Undo clear</Button>}
      <span className="life-muted">Save as Markdown to keep a copy beyond this visit.</span>
    </div>
  </form>;
}

function Shelf({ items }) {
  const { selected, select } = useContext(StoryContext);
  const [query, setQuery] = useState('');
  const filtered = items.filter(item => includes(item.title, query));
  return <div className="life-story__shelf">
    <h3>Open stories</h3>
    {items.length > 5 && <input type="search" placeholder="Filter titles" aria-label="Filter titles"
      value={query} onChange={event => setQuery(event.target.value)} />}
    {!filtered.length && <p className="life-muted">No matching titles. Try another name.</p>}
    <div className="life-story__list">
      {filtered.map(item => <Button bare key={item.path} className="life-story__row" aria-current={selected === item.path || undefined}
        onClick={() => select(item.path)}>{item.title}</Button>)}
    </div>
  </div>;
}

function Reader({ story }) {
  const { enabled } = useLifeFeatures();
  const { stories, select, setSubject, setFilter, setType, section, setSection } = useContext(StoryContext);
  const years = useMemo(() => volumeYears(story, stories), [story, stories]);
  const group = story.sections.find(s => s.name === section) ?? story.sections[0];
  const markdown = story.markdown.startsWith('# ' + story.title + '\n')
    ? story.markdown.slice(story.title.length + 3).trimStart() : story.markdown;
  const companion = story.narrative && stories.find(item => item.path === story.path.replace(/[^/]+$/, () => story.narrative));
  return <article className="life-story__reader">
    <h3>{story.title}</h3>
    {story.dates && <StoryDate value={story.dates} />}
    {story.subtitle && <p>{story.subtitle}</p>}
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
        {annual && <Button bare className="life-story__row" onClick={() => select(annual.path)}>Read {annual.title}</Button>}
        {weeklies.map(item => <Button bare className="life-story__row" key={item.path} onClick={() => select(item.path)}>{item.title}</Button>)}
      </div>
    </details>)}
    {markdown && <Prose body={markdown} />}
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

export function StoryView() {
  const { enabled } = useLifeFeatures();
  const { stories, selected, select, dirty, setDraft, setPrompt } = useContext(StoryContext);
  const { pathname, state } = useLocation();
  const navigate = useNavigate();
  useEffect(() => {
    if (!state?.compose && !state?.prompt) return;
    select('');
    if (!dirty) {
      const initial = newDraft();
      if (typeof state.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(state.date) && formatDate(state.date)) initial.date = state.date;
      setDraft(initial);
      setPrompt(typeof state.prompt === 'string' ? state.prompt : '');
    }
    // Consume a one-time shortcut. Back from a dated entry must return to
    // that entry, even if the page first opened through a capture action.
    navigate(pathname, { replace: true, state: null });
  }, [pathname, state, navigate, dirty, select, setDraft, setPrompt]);
  const story = stories.find(item => item.path === selected);
  function editCopy() {
    const names = type => story.subjects.filter(item => item.type === type).map(s => s.name).join(', ');
    setDraft({
      title: story.title, body: story.markdown, date: /^\d{4}-\d{2}-\d{2}$/.test(story.dates) ? story.dates : '',
      people: names('People'), places: names('Places'), themes: names('Themes'),
    });
    setPrompt('');
    select('');
  }
  return <div className="life-story">
    <header>
      <h2>My Story</h2>
      {story && <div className="life-story__actions">
        {story.markdown && !dirty && <Button bare className="life-action" onClick={editCopy}>Edit a copy</Button>}
        <Button bare className="life-action" onClick={() => select('')}>
          <IconPencil size={18} aria-hidden />{dirty ? 'Resume writing' : 'Write a memory'}
        </Button>
      </div>}
    </header>
    <div className="life-story__layout">
      {story ? <Reader key={selected} story={story} /> : <Writer />}
      <aside>
        {!!stories.length && <Shelf items={stories} />}
        <LocalArchive />
        {enabled('atlas') && <Link to="/life/atlas" className="life-action">Explore Atlas</Link>}
      </aside>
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
  const { atlas, stories, subject, setSubject, select, filter, setFilter, type, setType } = useContext(StoryContext);
  const matches = atlas.filter(item => (!type || item.type === type) && includes(item.name, filter));
  const current = matches.find(item => item.key === subject) ?? matches[0];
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
      <div className="life-story__actions">
        <label className="life-story__search"><IconSearch size={18} aria-hidden />
          <input type="search" aria-label="Search Atlas" placeholder="Search Atlas" value={filter}
            onChange={event => setFilter(event.target.value)} />
        </label>
        <Select aria-label="Subject type" density="compact" value={type} onChange={event => setType(event.target.value)}>
          <option value="">All subjects</option>
          {[...new Set(atlas.map(item => item.type))].map(t => <option key={t}>{t}</option>)}
        </Select>
      </div>
      {!current ? <p>No matches. <Button bare className="life-action" onClick={() => { setFilter(''); setType(''); }}>Clear filters</Button></p>
        : <div className="life-story__layout life-story__atlas">
          <div className="life-story__list">
            {matches.map(item => <Button bare key={item.key} className="life-story__row" aria-current={item === current || undefined}
              onClick={() => setSubject(item.key)}>{item.name}<span>{item.type}</span></Button>)}
          </div>
          <article>
            <h3>{current.name}</h3>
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
