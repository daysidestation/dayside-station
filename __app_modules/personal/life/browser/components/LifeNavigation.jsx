import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { IconBook2, IconBooks, IconMap2, IconSearch, IconPencil, IconMessages, IconInbox,
  IconAdjustmentsHorizontal, IconChevronDown, IconCheck, IconCalendar, IconBulb, IconTarget, IconCompass,
  IconUser, IconPhoto, IconNotebook, IconChartLine, IconFolder, IconTimeline, IconHeartbeat,
  IconDiamond, IconFlag, IconLeaf, IconClock, IconChecklist, IconFlask, IconSun, IconList, IconStars } from '@tabler/icons-react';
import { Button, Select, Sheet } from '@/lib/ui';
import { lifeSections, useLifeFeatures } from '../hooks/useLifeFeatures.js';
import { useLifeUsername } from '../hooks/useLifeUser.js';
import { useGoals } from '../hooks/useLifePlan.js';
import { useLogActivity } from '../views/log/shared/useLogActivity.js';
import { useDirectionSearch } from '../views/direction/DirectionView.jsx';
import { useStorySearch } from '../views/story/StoryView.jsx';
import { formatDate } from '../lib/format.js';

const icons = {
  now: IconInbox, lately: IconSun, timeline: IconTimeline, photos: IconPhoto, journal: IconBook2, map: IconMap2,
  activity: IconHeartbeat, trends: IconChartLine, archive: IconFolder, atlas: IconCompass, story: IconBooks,
  alignment: IconCompass, portrait: IconUser, purpose: IconFlag, values: IconDiamond, beliefs: IconBulb, qualities: IconLeaf,
  patterns: IconStars, goals: IconTarget, projects: IconChecklist, practices: IconClock, experiments: IconFlask,
  vision: IconCompass, commitments: IconList, ceremonies: IconCalendar,
  coach: IconMessages, triage: IconInbox, review: IconNotebook,
};

export function ModuleIcon({ id }) {
  const Icon = icons[id] || IconBook2;
  return <Icon size={20} stroke={1.7} aria-hidden />;
}

export function SectionLinks({ items, current, label }) {
  const navigate = useNavigate();
  return <nav aria-label={label + ' sections'} className="life-sections">
    <label className="life-section-picker">{label}
      <Select density="compact" value={current} onChange={e => navigate(items.find(item => item.id === e.target.value).href)}>
        {items.map(item => <option value={item.id} key={item.id}>{item.label}</option>)}
      </Select>
    </label>
    {items.map(({ id, href, label: text }) => (
      <Link key={id} to={href} aria-current={id === current ? 'page' : undefined}>
        <ModuleIcon id={id}/>{text}
      </Link>
    ))}
  </nav>;
}

function Preferences({ close }) {
  const { modules, allowed, save } = useLifeFeatures();
  const [selection, set] = useState(() => modules.map(m => m.id));
  const navigate = useNavigate();
  const start = allowed.find(item => item.href && selection.includes(item.id));
  function submit(event) {
    event.preventDefault();
    if (!start) return;
    save(selection);
    close();
    navigate(start.href, { replace: true });
  }
  return <form onSubmit={submit} className="life-settings">
    <p>Choose what to show on this browser. Hiding a tool leaves its records and reminders in place.</p>
    <div className="life-presets">
      <Button variant="plain" density="compact" onClick={() => set(allowed.map(m => m.id))}>All features</Button>
      {allowed.filter(m => ['journal','photos','goals'].includes(m.id)).map(item =>
        <Button variant="plain" density="compact" key={item.id} aria-pressed={selection.length === 1 && selection.includes(item.id)}
          onClick={() => set([item.id])}>{item.label} only</Button>)}
    </div>
    {lifeSections.map(section => {
      const choices = allowed.filter(m => m.group === section.id);
      const full = choices.every(item => selection.includes(item.id));
      return <fieldset key={section.id}>
        <legend className="life-row">{section.label}
          {choices.length > 1 && <Button variant="plain" density="compact" aria-label={(full ? 'Hide ' : 'Show ') + section.label}
            onClick={() => set([...selection.filter(id => !choices.some(item => item.id === id)), ...(full ? [] : choices.map(item => item.id))])}>
            {full ? 'Hide all' : 'Show all'}
          </Button>}
        </legend>
        <div>{choices.map(({id,label}) =>
          <label key={id}><input type="checkbox" checked={selection.includes(id)}
            disabled={section.id === 'story' && id !== 'story' && !selection.includes('story')}
            onChange={e => set(e.target.checked ? [...selection,id] : selection.filter(key => key !== id))} />{label}</label>)}</div>
      </fieldset>;
    })}
    <div className="life-settings-save">
      <span role="status">{start ? 'Opens to ' + start.label : 'Choose a page to open.'}</span>
      <Button density="compact" wrapLabel={false} type="submit" disabled={!start}><IconCheck size={17} aria-hidden/>Save choices</Button>
    </div>
  </form>;
}

function Results({ items, close }) {
  return items.map(({ id, label, detail, href, onSelect, state }, i) =>
    <Link className="life-result" to={href} state={state} key={id || i} onClick={() => { onSelect?.(); close(); }}>
      {id && <ModuleIcon id={id}/>}<span>{label}{detail && <small>{detail}</small>}</span>
    </Link>);
}

function GoalMatches({ term, close }) {
  const { goals, loading, error } = useGoals();
  if (loading || error) return <p role="status">{error ? 'Goals unavailable.' : 'Checking goals…'}</p>;
  const items = goals.filter(g => g.name?.toLowerCase().includes(term)).slice(0,6)
    .map(g => ({ label: g.name, detail: 'Goal', href: '/life/plan/goals/' + encodeURIComponent(g.id) }));
  return items.length ? <Results items={items} close={close}/> : <p>No matching goals.</p>;
}

function DayMatches({ term, close }) {
  const { days, loading, error } = useLogActivity({ scope:'month' });
  if (loading || error) return <p role="status">{error ? 'Lifelog unavailable.' : 'Checking this month…'}</p>;
  const items = Object.entries(days).sort(([a],[b]) => b.localeCompare(a)).flatMap(([date,day]) => {
    const found = day.summaries?.find(s => [s.source,s.text].some(v => v?.toLowerCase().includes(term)));
    if (!found && !date.includes(term) && !formatDate(date).toLowerCase().includes(term)) return [];
    return [{ label: formatDate(date), detail: found?.text?.slice(0,110), href:'/life/log/' + date }];
  }).slice(0,6);
  return items.length ? <Results items={items} close={close}/> : <p>No matching days this month.</p>;
}

function Search({ close }) {
  const [query,set] = useState('');
  const term = query.trim().toLowerCase();
  const { modules, enabled } = useLifeFeatures();
  const owner = useLifeUsername();
  const matches = [...useStorySearch(term), ...useDirectionSearch(term)];
  const pages = modules.filter(m => m.href && m.label.toLowerCase().includes(term));
  return <div className="life-search">
    <input className="ds-input" data-autofocus aria-label="Search Life" type="search" value={query} onChange={e => set(e.target.value)}
      placeholder="Search Life" />
    <Results items={pages} close={close}/>
    {term && <>
      <Results items={matches} close={close}/>
      {!pages.length && !matches.length && <p>No matching pages or open stories.</p>}
      {owner && enabled('goals') && <GoalMatches term={term} close={close}/>}
      {owner && enabled('timeline') && <DayMatches term={term} close={close}/>}
    </>}
  </div>;
}

export function LifeTools({ panel, setPanel }) {
  const { modules, enabled } = useLifeFeatures();
  const close = () => setPanel(null);
  const capture = modules.filter(m => ['journal','story'].includes(m.id)).map(m =>
    ({ ...m, state:{ compose:true }, label:m.id === 'story' ? 'Write a memory' : 'New journal entry' }));
  const titles = { settings:'Customize Life', tools:'Life tools', search:'Search', capture:'Capture' };
  const tools = modules.filter(m => (m.group === 'tools' && m.href) || m.id === 'atlas');
  return <Sheet open={!!panel} title={titles[panel]} onClose={close}>
    <div className="life-tools">
      {panel === 'settings' && <Preferences close={close}/>}
      {panel === 'search' && <Search close={close}/>}
      {panel === 'tools' && <>
        {enabled('capture') && (capture.length > 0 || enabled('notes')) &&
          <Button variant="plain" density="compact" className="life-result" wrapLabel={false} onClick={() => setPanel('capture')}><IconPencil size={20}/>Capture</Button>}
        <Results items={tools} close={close}/>
        <Button variant="plain" density="compact" className="life-result" wrapLabel={false} onClick={() => setPanel('settings')}><IconAdjustmentsHorizontal size={20}/>Customize Life</Button>
      </>}
      {panel === 'capture' && <>
        <Results items={capture} close={close}/>
        {enabled('notes') && <Link to="/notes" target="_blank" rel="noopener noreferrer" className="life-result" onClick={close}><IconNotebook size={20}/>Open Notes in a new tab</Link>}
      </>}
    </div>
  </Sheet>;
}

export function HeaderControls({ setPanel }) {
  const { enabled } = useLifeFeatures();
  return <>
    {enabled('search') && <Button variant="plain" density="compact" wrapLabel={false} aria-label="Search Life" onClick={() => setPanel('search')}><IconSearch size={20}/></Button>}
    <Button variant="plain" density="compact" wrapLabel={false} aria-label="Life tools" onClick={() => setPanel('tools')}>Tools<IconChevronDown size={15}/></Button>
  </>;
}
