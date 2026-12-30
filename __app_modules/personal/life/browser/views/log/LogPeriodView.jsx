import { startOfCalendarWeek } from '@/lib/calendarDay.js';
import { LifePage } from '../../components/index.js';
import { formatDate, humanize } from '../../lib/format.js';
import { ActivityHeatmap } from './shared/ActivityHeatmap.jsx';
import { LogReadRegion } from './shared/LogReadRegion.jsx';
import { formatLogRangeTitle } from './shared/formatLogRangeTitle.js';
import { summarizeActivityDays } from './shared/summarizeActivityDays.js';
import { useLogActivity } from './shared/useLogActivity.js';
import { DailyRows } from './DailyRows.jsx';

const grouping = {
  month: date => 'Week of ' + formatDate(startOfCalendarWeek(date, 1)),
  season: date => formatDate(date, { month: 'long', year: 'numeric' }),
  year: date => date.slice(0, 4) + ' Q' + Math.ceil(Number(date.slice(5, 7)) / 3),
  decade: date => date.slice(0, 4),
};

export function LogPeriodView({ scope, username, end, categories }) {
  const read = useLogActivity({ scope, username, end, categories });
  const periods = new Map();
  for (const date of Object.keys(read.days).sort().reverse()) {
    const key = grouping[scope](date);
    if (!periods.has(key)) periods.set(key, {});
    periods.get(key)[date] = read.days[date];
  }

  return (
    <LogReadRegion read={read}>
      <LifePage title={formatLogRangeTitle(humanize(scope), read)}>
        {periods.size === 0 ? <p className="life-muted">No records for this period. Try a different end date.</p> : (
          <>
            <ActivityHeatmap days={read.days} weekStartsOn={1} />
            <div>
              {Array.from(periods, ([name, days]) => {
                const { activeDayCount, dayCount, distinctSourceCount: count } = summarizeActivityDays(days);
                return (
                  <details className="life-log-range" key={name}>
                    <summary>
                      {name}
                      <span>{activeDayCount} of {dayCount} days recorded</span>
                      <span>{count} {count === 1 ? 'source' : 'sources'}</span>
                    </summary>
                    {count ? <DailyRows days={days} categories={categories} /> : <p className="life-muted">No matching records. Try a different period or filter.</p>}
                  </details>
                );
              })}
            </div>
          </>
        )}
      </LifePage>
    </LogReadRegion>
  );
}
