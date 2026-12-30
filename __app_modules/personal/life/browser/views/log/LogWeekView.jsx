import { useLogActivity } from './shared/useLogActivity.js';
import { useLifeFeatures } from '../../hooks/useLifeFeatures.js';
import { sourceCatalog } from './shared/logModels.js';
import { SourceIcon } from './shared/SourceIcon.jsx';
import { formatDate } from '../../lib/format.js';
import { DailyRows } from './DailyRows.jsx';
import { LifePage } from '../../components/index.js';
import { LogReadRegion } from './shared/LogReadRegion.jsx';
import { formatLogRangeTitle } from './shared/formatLogRangeTitle.js';

// Transpose the same filtered week so a recurring source can be read across dates.
function WeekSources({ days }) {
  const { enabled } = useLifeFeatures();
  const catalog = sourceCatalog(days, enabled);
  const dates = Object.keys(days).sort();
  if (dates.length < 2 || catalog.length < 2) return null;
  return <table className="life-week-sources">
    <caption>Recorded days</caption>
    <thead>
      <tr>
        <th scope="col">Source</th>
        {dates.map(date => <th scope="col" key={date}>
          <time dateTime={date} aria-label={formatDate(date)}>{Number(date.slice(-2))}</time>
        </th>)}
      </tr>
    </thead>
    <tbody>
      {catalog.map(({ source, label }) => <tr key={source}>
        <th scope="row"><span><SourceIcon source={source} />{label}</span></th>
        {dates.map(date => {
          const recorded = Object.hasOwn(days[date].sources ?? {}, source);
          return <td key={date} aria-label={recorded ? 'Recorded' : 'No record'}>
            <span data-recorded={recorded || undefined} />
          </td>;
        })}
      </tr>)}
    </tbody>
  </table>;
}

export function LogWeekView({ username, at, end, categories }) {
  const read = useLogActivity({ scope: 'week', username, at, end, categories });
  const hasRecords = Object.values(read.days).some(day => Object.keys(day.sources ?? {}).length);
  return (
    <LogReadRegion read={read}>
      <LifePage title={formatLogRangeTitle('Week', read)}>
        {!hasRecords && <p className="life-muted">{categories?.length
          ? 'No activity matches the selected categories this week. Try clearing a filter.'
          : 'No activity recorded this week. Choose a different end date.'}</p>}
        <div className="life-log-week">
          <div><DailyRows days={read.days} categories={categories} includeEmpty={!categories?.length} /></div>
          <WeekSources days={read.days} />
        </div>
      </LifePage>
    </LogReadRegion>
  );
}
