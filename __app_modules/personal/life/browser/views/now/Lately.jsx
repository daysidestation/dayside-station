import { useContext } from 'react';
import { LifePageScrollRef } from '../../components/LifePage.jsx';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Button, Select, UiIcon } from '@/lib/ui';
import { addCalendarDays } from '@/lib/calendarDay.js';
import { useApiResource } from '@/lib/hooks/useApiResource.js';
import { getUser } from '@/lib/auth.js';
import { useLifeFeatures } from '../../hooks/useLifeFeatures.js';
import { useLifeUsername } from '../../hooks/useLifeUser.js';
import { useLogActivity } from '../log/shared/useLogActivity.js';
import { useRecentStory } from '../story/StoryView.jsx';
import { ASSET, dateOf, media } from '../log/photoResources.js';
import { DailyRows } from '../log/DailyRows.jsx';
import { ReviewDueCard } from './ReviewDueCard.jsx';
import { formatDate, formatDateRange } from '../../lib/format.js';
import { LoadingState, ErrorState } from '../../components/index.js';
import { useGoalDay } from '../plan/GoalTracking.jsx';
import './Lately.scss';

const TITLES = { overview: 'Lately', days: 'Recent days', photos: 'Recent photos', reflections: 'Reflections' };

function useLookback(owner) {
  const today = useGoalDay();
  const { state, pathname } = useLocation();
  const navigate = useNavigate();
  const saved = state?.lately?.owner === owner ? state?.lately : null;
  const days = saved?.days === 30 ? 30 : 7;
  const end = saved?.end < today && formatDate(saved.end) ? saved.end : today;
  const start = addCalendarDays(end, 1 - days);
  // Lifelog includes its last day. Review and photo search stop before theirs.
  const period = { start, end: addCalendarDays(end, 1) };
  const select = (date, span = days) => navigate(pathname, {
    replace: true,
    state: { ...state, lately: { owner, days: span, end: date < today ? date : undefined } },
  });
  const latest = end === today;
  const weekly = days === 7;
  const label = latest ? (weekly ? 'this week' : 'the past 30 days') : 'these ' + days + ' days';
  const question = 'What do I want to remember about ' + label + '?';
  return { today, days, start, end, period, select, latest, weekly, label, question };
}

function LookbackControls({ range, review }) {
  const { start, end, days, today, period, select, latest, weekly, label, question } = range;
  return <div className="life-row life-lookback">
    <h3 aria-live="polite">{formatDateRange(start, end)}</h3>
    <div className="life-lookback-controls">
      <Select density="compact" aria-label="Look back" value={days}
        onChange={event => select(end, Number(event.target.value))}>
        <option value="7">7 days</option>
        <option value="30">30 days</option>
      </Select>
      <Button variant="plain" density="compact" aria-label={weekly ? 'Previous week' : 'Previous 30 days'}
        onClick={() => select(addCalendarDays(end, -days))}><UiIcon name="back" /></Button>
      <Button variant="plain" density="compact" aria-label={weekly ? 'Next week' : 'Next 30 days'}
        disabled={latest} onClick={() => select(addCalendarDays(end, days))}><UiIcon name="forward" /></Button>
      {!latest && <Button variant="plain" density="compact" onClick={() => select(today)}>Latest</Button>}
    </div>
    {review && <Link className="life-action" to="/life/review" state={{ period, weekly, question }}>
      Reflect on {label}
    </Link>}
  </div>;
}

function ReflectionPrompts({ range }) {
  const { period, weekly, question } = range;
  const prompts = [question, 'Who made a difference to me?', 'What took more time than I expected?'];
  return <section aria-label="Start a reflection">
    {prompts.map(prompt => <Link key={prompt} className="life-action life-shortcut" to="/life/review"
      state={{ period, weekly, question: prompt }}>
      {prompt}<UiIcon name="forward" />
    </Link>)}
  </section>;
}

function RecentDays({ range, owner }) {
  const { start, end, days, today } = range;
  const read = useLogActivity({ start, end });
  const ready = useContext(LifePageScrollRef);
  const hasRecords = Object.values(read.days).some(day => Object.keys(day.sources ?? {}).length);
  return <section ref={read.loading ? null : ready} aria-label="Recent days" className="life-recent-days">
    {read.loading ? <LoadingState label="recent days"/> : read.error
      ? <ErrorState label="Recent days" error={read.error} onRetry={read.refetch}/>
      : !hasRecords ? <p className="life-muted">No records for these dates. Try an earlier period.</p>
      : <DailyRows days={read.days} fromLife="Lately" today={today} />}
    <Link className="life-action" to="/life/log"
      state={{ logView: { owner, date: end, scope: days === 7 ? 'week' : 'month' } }}>Browse timeline</Link>
  </section>;
}

function RecentImages({ period, preview, gallery = false }) {
  const limit = gallery ? 48 : 4;
  const path = '/api/v1/content/query/search?source=immich&withExif=1&sort=date&limit=' + limit
    + '&time=' + period.start + '..' + period.end;
  const { data, error, loading, reload } = useApiResource(path, { label: 'recent photos', dedupe: false });
  const photos = data?.items?.filter(item => ASSET.test(item.id) && !item.metadata?.isHidden).slice(0, limit);
  if (preview && !photos?.length) return null;
  return <section>
    <div className="life-row">
      {!gallery && <h3>Photos</h3>}
      {gallery && photos?.length === limit && <small>Showing the latest {limit} photos</small>}
      <Link to="/life/log/photos" className="life-action">Library</Link>
    </div>
    {loading ? <LoadingState label="photos" /> : error ? <ErrorState label="Photos" error={error.message} onRetry={reload} />
      : !photos?.length ? <p className="life-muted">No photos for these dates.</p>
      : <div className="life-negative-strip">{photos.map(item => {
      const date = dateOf(item);
      return <Link key={item.id} to="/life/log/photos" state={{date}} aria-label={'Photos ' + (formatDate(date) || item.title)}>
        <img alt="" loading="lazy" src={media(item)}/>
      </Link>;
    })}</div>}
  </section>;
}

export function Lately({ onCapture, onCustomize, section = 'overview' }) {
  const { modules, enabled } = useLifeFeatures();
  const recent = useRecentStory();
  const owner = useLifeUsername();
  const range = useLookback(owner);
  const overview = section === 'overview';
  const showDays = (overview || section === 'days') && enabled('timeline');
  const showReview = (overview || section === 'reflections') && enabled('review');
  const showPhotos = (overview || section === 'photos') && enabled('photos') && !!owner && owner === getUser()?.sub;
  const hasLookback = showDays || showReview || showPhotos;
  const canCapture = enabled('capture') && (enabled('journal') || enabled('story') || enabled('notes'));
  return <div className="life-lately">
    <header className="life-row">
      <h2>{TITLES[section]}</h2>
      {canCapture && <Button density="compact" wrapLabel={false} onClick={onCapture}><UiIcon name="edit" />Capture</Button>}
    </header>
    {!hasLookback &&
      <section>
        <h3>Where would you like to start?</h3>
        {modules.filter(m => m.href && m.id !== 'lately').map(m =>
          <Link className="life-action life-shortcut" key={m.id} to={m.href}>{m.label}<UiIcon name="forward" /></Link>)}
        <Button variant="plain" density="compact" onClick={onCustomize}>Customize Life</Button>
      </section>}
    {showReview && <ReviewDueCard/>}
    {hasLookback && <LookbackControls range={range} review={overview && showReview} />}
    {hasLookback && <div className="life-edition">
      {showDays && <RecentDays range={range} owner={owner} />}
      {!overview && showPhotos && <RecentImages period={range.period} gallery />}
      {!overview && showReview && <ReflectionPrompts range={range} />}
      {overview && <aside>
        {showPhotos && <RecentImages period={range.period} preview={showDays} />}
        {recent && <Link to={recent.href} className="life-action life-shortcut" onClick={recent.onSelect}>
          <span><small>{recent.detail}</small>{recent.label}</span><UiIcon name="forward" /></Link>}
        <div>
          {enabled('alignment') && <Link className="life-action life-shortcut" to="/life/plan/alignment">Priorities and alignment<UiIcon name="forward" /></Link>}
          {enabled('ceremonies') && <Link className="life-action life-shortcut" to="/life/ceremony/unit_intention">Set an intention<UiIcon name="forward" /></Link>}
        </div>
      </aside>}
    </div>}
  </div>;
}
