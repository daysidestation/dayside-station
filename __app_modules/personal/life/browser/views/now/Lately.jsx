import { useContext } from 'react';
import { LifePageScrollRef } from '../../components/LifePage.jsx';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { IconChevronRight, IconPencil, IconChevronLeft } from '@tabler/icons-react';
import { Button } from '@/lib/ui';
import { localDateKey, addCalendarDays } from '@/lib/calendarDay.js';
import { useApiResource } from '@/lib/hooks/useApiResource.js';
import { DaysideMediaPath } from '@/lib/api.mjs';
import { getUser } from '@/lib/auth.js';
import { useLifeFeatures } from '../../hooks/useLifeFeatures.js';
import { useLifeUsername } from '../../hooks/useLifeUser.js';
import { useLogActivity } from '../log/shared/useLogActivity.js';
import { useGoals } from '../../hooks/useLifePlan.js';
import { useRecentStory } from '../story/StoryView.jsx';
import { sourceLabel } from '../log/shared/SourceIcon.jsx';
import { ReviewDueCard } from './ReviewDueCard.jsx';
import { formatDate, formatDateRange } from '../../lib/format.js';
import { LoadingState, ErrorState } from '../../components/index.js';
import './Lately.scss';

function Week() {
  const today = localDateKey();
  const owner = useLifeUsername();
  const { state } = useLocation();
  const navigate = useNavigate();
  const offset = state?.week?.owner === owner ? state.week.offset : 0;
  const setOffset = value => navigate('/life/now', { replace: true, state: { week: { owner, offset: value } } });
  const end = addCalendarDays(today, offset);
  const start = addCalendarDays(end, -6);
  const read = useLogActivity({ start, end });
  const ready = useContext(LifePageScrollRef);
  const rows = Object.entries(read.days).filter(([, day]) => Object.keys(day.sources ?? {}).length)
    .sort(([a], [b]) => b.localeCompare(a));
  return <section ref={read.loading ? null : ready} aria-label="Recent days" className="life-week">
    <div className="life-row">
      <h3>{offset ? formatDateRange(start, end) : 'Past seven days'}</h3>
      <div>
        <Button bare aria-label="Previous week" className="life-action" onClick={() => setOffset(offset - 7)}><IconChevronLeft size={19}/></Button>
        <Button bare aria-label="Next week" className="life-action" disabled={!offset} onClick={() => setOffset(offset + 7)}><IconChevronRight size={19}/></Button>
      </div>
    </div>
    {read.loading ? <LoadingState label="recent days"/> : read.error
      ? <ErrorState label="Recent days" error={read.error} onRetry={read.refetch}/>
      : !rows.length ? <p className="life-muted">No records for these dates. Try an earlier week.</p>
      : rows.map(([date,day]) => {
        const sources = Object.keys(day.sources).map(sourceLabel);
        const summary = day.summaries?.find(entry => entry.text?.trim())?.text;
        return <Link key={date} className="life-day" state={{ fromLife: 'Lately' }} to={'/life/log/' + date}>
          <time dateTime={date}><span>{formatDate(date,{ month:'short', day:'numeric' })}</span>
            <small>{date === today ? 'Today' : formatDate(date,{ weekday:'long' })}</small></time>
          <div><span>{summary || sources.join(', ')}</span>
            {summary && <small>{sources.join(', ')}</small>}</div>
          <IconChevronRight size={17} aria-hidden/>
        </Link>;
      })}
    <Link className="life-action" to="/life/log" state={{logView:{ owner, date:end }}}>Browse timeline</Link>
  </section>;
}

function FocusGoals() {
  const { goals, loading, error, refetch } = useGoals();
  const current = goals.filter(g => ['committed','ready','considered'].includes(g.state)).slice(0,3);
  return <section className="life-focus">
    <div className="life-row"><h3>In focus</h3><Link className="life-action" to="/life/plan/goals">All goals</Link></div>
    {loading ? <LoadingState label="goals"/> : error ? <ErrorState label="Goals" error={error} onRetry={refetch}/> :
      current.length ? current.map(goal =>
        <Link className="life-focus-goal" key={goal.id} to={'/life/plan/goals/' + encodeURIComponent(goal.id)}>
          <span>{goal.name}</span>
          {goal.why && <small>{goal.why}</small>}
          {Number.isFinite(goal.progress) && <span className="life-meter">
            <progress aria-label={goal.name} value={goal.progress} max="1" />{Math.round(goal.progress * 100)}%
          </span>}
        </Link>) : <Link className="life-action" to="/life/plan/goals">Choose a goal to work toward</Link>}
  </section>;
}

function RecentImages() {
  const { data } = useApiResource('/api/v1/content/query/search?source=immich&withExif=1&sort=date&limit=4',
    { label:'recent photos', dedupe:false });
  const photos = data?.items?.filter(item => /^immich:[\w-]+$/.test(item.id) && !item.metadata?.isHidden).slice(0,4);
  if (!photos?.length) return null;
  return <section>
    <div className="life-row"><h3>Recent photos</h3><Link to="/life/log/photos" className="life-action">Library</Link></div>
    <div className="life-negative-strip">{photos.map(item => {
      const date = item.metadata?.localDateTime?.slice(0,10);
      return <Link key={item.id} to="/life/log/photos" state={{date}} aria-label={'Photos ' + (formatDate(date) || item.title)}>
        <img alt="" loading="lazy" src={DaysideMediaPath('/api/v1/proxy/immich/assets/' + item.id.slice(7) + '/thumbnail')}/>
      </Link>;
    })}</div>
  </section>;
}

export function Lately({ onCapture, onCustomize }) {
  const { modules, enabled } = useLifeFeatures();
  const recent = useRecentStory();
  const owner = useLifeUsername();
  const canCapture = enabled('capture') && (enabled('journal') || enabled('story') || enabled('notes'));
  const now = localDateKey();
  return <div className="life-lately">
    <header className="life-row">
      <h2>{formatDate(now,{ weekday:'long', month:'long', day:'numeric' })}</h2>
      {canCapture && <Button bare className="life-primary" onClick={onCapture}><IconPencil size={18}/>Capture</Button>}
    </header>
    {!enabled('timeline') && !enabled('goals') && !enabled('review') &&
      <section>
        <h3>Where would you like to start?</h3>
        {modules.filter(m => m.href && m.id !== 'lately').map(m =>
          <Link className="life-shortcut" key={m.id} to={m.href}>{m.label}<IconChevronRight size={16}/></Link>)}
        <Button bare className="life-action" onClick={onCustomize}>Customize Life</Button>
      </section>}
    {enabled('review') && <ReviewDueCard/>}
    {(enabled('timeline') || enabled('goals') || enabled('review')) && <div className="life-edition">
      {enabled('timeline') && <Week/>}
      <aside>
        {enabled('photos') && owner === getUser()?.sub && <RecentImages/>}
        {recent && <Link to={recent.href} className="life-shortcut" onClick={recent.onSelect}>
          <span><small>{recent.detail}</small>{recent.label}</span><IconChevronRight size={16}/></Link>}
        {enabled('goals') && <FocusGoals/>}
        {enabled('review') && <section className="life-reflect">
          <h3>Looking back</h3>
          <p>What do you want to remember about this week?</p>
          <Link className="life-action" to="/life/review" state={{period:{start:addCalendarDays(now,-6),end:addCalendarDays(now,1)},weekly:true}}>Reflect on this week</Link>
        </section>}
        <div>
          {enabled('alignment') && <Link className="life-shortcut" to="/life/plan/alignment">Priorities and alignment<IconChevronRight size={16}/></Link>}
          {enabled('ceremonies') && <Link className="life-shortcut" to="/life/ceremony/unit_intention">Set an intention<IconChevronRight size={16}/></Link>}
        </div>
      </aside>
    </div>}
  </div>;
}
