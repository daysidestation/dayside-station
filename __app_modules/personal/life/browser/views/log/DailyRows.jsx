import { Link } from 'react-router-dom';
import { UiIcon } from '@/lib/ui';
import { useLifeUsername } from '../../hooks/useLifeUser.js';
import { formatDate } from '../../lib/format.js';
import { SourceBadges } from './shared/SourceIcon.jsx';
import './Log.scss';

export function DailyRows({ days, fromLife = 'timeline', today, includeEmpty = false, showSummaries = false, categories }) {
  const owner = useLifeUsername();
  const state = categories?.length ? { fromLife, filter: { owner, categories } } : { fromLife };
  return Object.keys(days).sort().reverse().map(date => {
    const { sources, summaries } = days[date];
    const count = Object.keys(sources ?? {}).length;
    if (!count && !includeEmpty) return null;
    return (
      <div key={date}>
        <Link className="life-day-link" state={state} to={'/life/log/' + date}>
          <time dateTime={date} aria-label={formatDate(date)}>
            <strong>{Number(date.slice(-2))}</strong>
            <span>{date === today ? 'Today' : formatDate(date, { weekday: 'long' })}
              <small>{formatDate(date, { month: 'short' })}</small>
            </span>
          </time>
          <SourceBadges sources={sources ?? {}} />
          <span className="life-day-count">{count} {count === 1 ? 'source' : 'sources'} <UiIcon name="forward" /></span>
        </Link>
        {showSummaries && summaries?.map(({ text, source }, index) =>
          text && <p className="life-category-summary" key={source + ':' + index}>{text}</p>)}
      </div>
    );
  });
}
