import { Link } from 'react-router-dom';
import { UiIcon } from '@/lib/ui';
import { useLogActivity } from './shared/useLogActivity.js';
import { sourceLabel } from './shared/SourceIcon.jsx';
import { LifePage } from '../../components/index.js';
import { LogReadRegion } from './shared/LogReadRegion.jsx';
import { formatLogRangeTitle } from './shared/formatLogRangeTitle.js';
import { formatDate } from '../../lib/format.js';
import './Log.scss';

export function DailyRows({ days, allSummaries = false }) {
  return Object.keys(days).sort().reverse().map(date => {
    const day = days[date];
    const sources = Object.keys(day.sources ?? {});
    if (!sources.length) return null;
    const summaries = day.summaries?.filter(s => s.text) ?? [];
    return (
      <Link className="life-action life-day-link" state={{ fromLife: 'timeline' }} key={date} to={'/life/log/' + date}>
        <time dateTime={date}>{formatDate(date, { weekday: 'short', month: 'short', day: 'numeric' })}</time>
        <div>
          <strong>{sources.map(sourceLabel).join(', ')}</strong>
          {(allSummaries ? summaries : summaries.slice(0, 1)).map((s, index) => <p key={index}>{s.text}</p>)}
        </div>
        <UiIcon name="forward" />
      </Link>
    );
  });
}

export function LogWeekView({ username, at, end, categories }) {
  const read = useLogActivity({ scope: 'week', username, at, end, categories });
  const dates = Object.keys(read.days).sort();
  const hasRecords = dates.some(date => Object.keys(read.days[date].sources ?? {}).length);
  return (
    <LogReadRegion read={read}>
      <LifePage title={formatLogRangeTitle('Week', read)}>
        {dates.length > 0 && (
          <div className="life-week-strip">
            {dates.map(date => {
              const count = Object.keys(read.days[date].sources ?? {}).length;
              return (
                <Link className="life-action" state={{ fromLife: 'timeline' }} to={'/life/log/' + date} key={date} aria-label={formatDate(date) + ', ' + count + ' sources'}>
                  <time dateTime={date}>{formatDate(date, { weekday: 'short' })}</time>
                  <strong>{Number(date.slice(-2))}</strong>
                  <svg width="36" height="4" aria-hidden>
                    <title>{date + ': ' + count + ' sources'}</title>
                    <rect width={Math.min(36, count * 4)} height="4" rx="2" fill="currentColor" />
                  </svg>
                </Link>
              );
            })}
          </div>
        )}
        {hasRecords ? <div><DailyRows days={read.days} /></div> : (
          <p className="life-muted">{categories?.length
            ? 'No activity matches the selected categories this week. Try clearing a filter.'
            : 'No activity recorded this week. Choose a different end date.'}</p>
        )}
      </LifePage>
    </LogReadRegion>
  );
}
