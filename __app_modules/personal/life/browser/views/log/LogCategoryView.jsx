import { LifePage } from '../../components/index.js';
import { humanize } from '../../lib/format.js';
import { LogReadRegion } from './shared/LogReadRegion.jsx';
import { useLogActivity } from './shared/useLogActivity.js';
import { ActivityHeatmap } from './shared/ActivityHeatmap.jsx';
import { DailyRows } from './LogWeekView.jsx';

export function LogCategoryView({ category, scope = 'month', username }) {
  const read = useLogActivity({ category, scope, username });
  const count = Object.values(read.days).filter(day => Object.keys(day.sources ?? {}).length).length;
  return (
    <LogReadRegion read={read}>
      <LifePage title={humanize(category)}>
        <div className="life-log">
          {count ? (
            <>
              <p className="life-muted">{count} {count === 1 ? 'active day' : 'active days'}</p>
              <ActivityHeatmap days={read.days} startDate={read.startDate} endDate={read.endDate} />
              <DailyRows days={read.days} allSummaries />
            </>
          ) : <p className="life-muted">No records for this category in the current period.</p>}
        </div>
      </LifePage>
    </LogReadRegion>
  );
}
