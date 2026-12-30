import { useContext } from 'react';
import { LifePageScrollRef } from '../../components/LifePage.jsx';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Progress } from '@mantine/core';
import { Button, UiIcon } from '@/lib/ui';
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
import { CheckIn, useGoalDay, useGoalReadings } from '../plan/GoalTracking.jsx';
import { scheduled, goalReading } from '../plan/goalTracking.js';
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
        <Button variant="plain" density="compact" aria-label="Previous week" onClick={() => setOffset(offset - 7)}><UiIcon name="back" /></Button>
        <Button variant="plain" density="compact" aria-label="Next week" disabled={!offset} onClick={() => setOffset(offset + 7)}><UiIcon name="forward" /></Button>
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
          <UiIcon name="forward" />
        </Link>;
      })}
    <Link className="life-action" to="/life/log" state={{logView:{ owner, date:end }}}>Browse timeline</Link>
  </section>;
}

function FocusGoals() {
  const { goals, loading, error, refetch, updateTracking } = useGoals();
  const today = useGoalDay();
  const current = goals.filter(goal => scheduled(goal, today));
  const sources = useGoalReadings(current, today);
  const visible = current.map(goal => ({ goal, reading: goalReading(goal, sources, today) }))
    .filter(({ goal, reading }) => goal.tracking.focus !== 'pending' || !reading.met);

  return <section className="life-focus" aria-label="In focus">
    <div className="life-row"><h3>In focus</h3><Link className="life-action" to="/life/plan/goals">Choose goals</Link></div>
    {loading ? <LoadingState label="goals"/> : error ? <ErrorState label="Goals" error={error} onRetry={refetch}/> :
      visible.length ? visible.map(({ goal, reading }) =>
        <div className="life-focus-item" key={goal.id}>
          <Link className="life-focus-goal" to={'/life/plan/goals/' + encodeURIComponent(goal.id)}>
            <span>{goal.name}</span>
            <small>{reading.label} · <span>{reading.detail}</span></small>
            {Number.isFinite(reading.progress) && <div className="life-meter">
              <Progress aria-label={goal.name} size="sm" color="var(--ds-accent)" value={reading.progress * 100} />
              {Math.round(reading.progress * 100)}%
            </div>}
          </Link>
          <CheckIn goal={goal} today={today} updateTracking={updateTracking}/>
        </div>) : <p className="life-muted">{current.length ? 'You’ve met today’s targets.' :
          goals.some(goal => goal.tracking && goal.tracking.focus !== 'off') ? 'No goals scheduled today.' :
            'Use Tracking in Goals to choose what appears here and when.'}</p>}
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
  const showFocus = enabled('goals') && enabled('focus');
  const canCapture = enabled('capture') && (enabled('journal') || enabled('story') || enabled('notes'));
  const now = localDateKey();
  return <div className="life-lately">
    <header className="life-row">
      <h2>{formatDate(now,{ weekday:'long', month:'long', day:'numeric' })}</h2>
      {canCapture && <Button density="compact" wrapLabel={false} onClick={onCapture}><UiIcon name="edit" />Capture</Button>}
    </header>
    {!enabled('timeline') && !showFocus && !enabled('review') &&
      <section>
        <h3>Where would you like to start?</h3>
        {modules.filter(m => m.href && m.id !== 'lately').map(m =>
          <Link className="life-action life-shortcut" key={m.id} to={m.href}>{m.label}<UiIcon name="forward" /></Link>)}
        <Button variant="plain" density="compact" onClick={onCustomize}>Customize Life</Button>
      </section>}
    {enabled('review') && <ReviewDueCard/>}
    {(enabled('timeline') || showFocus || enabled('review')) && <div className="life-edition">
      {enabled('timeline') && <Week/>}
      <aside>
        {enabled('photos') && owner === getUser()?.sub && <RecentImages/>}
        {recent && <Link to={recent.href} className="life-action life-shortcut" onClick={recent.onSelect}>
          <span><small>{recent.detail}</small>{recent.label}</span><UiIcon name="forward" /></Link>}
        {showFocus && <FocusGoals/>}
        {enabled('review') && <section className="life-reflect">
          <h3>Looking back</h3>
          <p>What do you want to remember about this week?</p>
          <Link className="life-action" to="/life/review" state={{period:{start:addCalendarDays(now,-6),end:addCalendarDays(now,1)},weekly:true}}>Reflect on this week</Link>
        </section>}
        <div>
          {enabled('alignment') && <Link className="life-action life-shortcut" to="/life/plan/alignment">Priorities and alignment<UiIcon name="forward" /></Link>}
          {enabled('ceremonies') && <Link className="life-action life-shortcut" to="/life/ceremony/unit_intention">Set an intention<UiIcon name="forward" /></Link>}
        </div>
      </aside>
    </div>}
  </div>;
}
