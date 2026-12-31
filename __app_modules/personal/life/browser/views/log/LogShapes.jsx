import { Skeleton, SkeletonText } from '@/lib/ui';
import { DAYS_IN_WEEK, heatmapSize, MAP_HEIGHT, MAP_WIDTH, TREND_HEIGHT } from './shared/logLayout.js';
import './Log.scss';
import './DayLocation.scss';

export function DailyRowsShape({ count = DAYS_IN_WEEK, showSummaries = false }) {
  return <div aria-hidden="true">
    {Array.from({ length: count }, (_, i) => <div key={i}>
      <div className="life-day-link">
        <time>
          <strong><SkeletonText /></strong>
          <span><SkeletonText width="7ch" /><small><SkeletonText width="3ch" /></small></span>
        </time>
        <div className="life-source-badges">
          {['9ch', '7ch', '9ch', '9ch'].map((width, j) =>
            <span key={j} className="life-source-badge"><SkeletonText width={width} /></span>)}
        </div>
        <span className="life-day-count"><SkeletonText width="10ch" /></span>
      </div>
      {showSummaries && <p className="life-category-summary"><SkeletonText width="68%" /></p>}
    </div>)}
  </div>;
}

export function WeekShape({ count = DAYS_IN_WEEK }) {
  return <div className="life-log-week" aria-hidden="true">
    <DailyRowsShape count={count} />
    <table className="life-week-sources">
      <caption>Recorded days</caption>
      <tbody>
        {Array.from({ length: 6 }, (_, i) => <tr key={i}>
          <th><SkeletonText width="70%" /></th>
          {Array.from({ length: count }, (_, j) => <td key={j}><Skeleton circle height="var(--ds-space-sm)" style={{ margin: 'auto' }} /></td>)}
        </tr>)}
      </tbody>
    </table>
  </div>;
}

function HeatmapShape({ weeks }) {
  return <Skeleton width={heatmapSize(weeks)} height={heatmapSize(DAYS_IN_WEEK)} style={{ maxWidth: '100%' }} />;
}

export function CategoryShape({ count = 10 }) {
  return <div className="life-log" aria-hidden="true">
    <p><SkeletonText width="12ch" /></p>
    <HeatmapShape weeks={5} />
    <DailyRowsShape count={count} showSummaries />
  </div>;
}

function PeriodShape({ count, weeks }) {
  return <div className="life-log-page-shape" aria-hidden="true">
    <HeatmapShape weeks={weeks} />
    <div>
      {Array.from({ length: count }, (_, i) => <div className="life-log-range" key={i}>
        <div className="life-log-tools"><SkeletonText width="17ch" /><SkeletonText width="14ch" /><SkeletonText width="7ch" /></div>
      </div>)}
    </div>
  </div>;
}

export const periodShapes = {
  month: () => <PeriodShape count={5} weeks={5} />,
  season: () => <PeriodShape count={4} weeks={14} />,
  year: () => <PeriodShape count={5} weeks={53} />,
  decade: () => <PeriodShape count={11} weeks={522} />,
};

export function MapShape({ standalone = true }) {
  return <div className="life-day-location" aria-hidden="true">
    {!standalone && <h3>Movement</h3>}
    <div className="life-day-map">
      <Skeleton style={{ aspectRatio: MAP_WIDTH + ' / ' + MAP_HEIGHT }} />
    </div>
  </div>;
}

export function DayShape({ count = 4 }) {
  return <div className="life-log" aria-hidden="true">
    {Array.from({ length: count }, (_, i) => <article className="life-record" key={i}>
      <h3><SkeletonText width="10ch" /></h3>
      <p><SkeletonText width={i % 2 ? '72%' : '48%'} /></p>
    </article>)}
  </div>;
}

export function DayWithMapShape() {
  return <div className="life-log-page-shape" aria-hidden="true"><DayShape /><MapShape standalone={false} /></div>;
}

export function PhotoGridShape({ count = 48 }) {
  return <div className="life-photo-grid" aria-hidden="true">
    {Array.from({ length: count }, (_, i) => <div key={i} className="life-photo-item">
      <Skeleton className="life-photo-open" radius={0} />
    </div>)}
  </div>;
}

export function JournalHistoryShape({ count = 10 }) {
  return <div aria-hidden="true">
    {Array.from({ length: count }, (_, i) => <article className="life-journal-day" key={i}>
      <h4><SkeletonText width="85%" /></h4>
      <div><p><SkeletonText width="98%" /><SkeletonText width="60%" /></p></div>
    </article>)}
  </div>;
}

function Control({ width }) {
  return <Skeleton height="var(--ds-control-touch-target)" width={width} style={{ maxWidth: '100%' }} />;
}

function RecordsShape({ byArchive }) {
  return <div className="life-log-records" aria-hidden="true">
    <div>
      <h3>{byArchive ? 'Sources' : 'Recorded days'}</h3>
      {Array.from({ length: 5 }, (_, i) => <div className="life-log-source" key={i}>
        <SkeletonText width="48%" /><SkeletonText width={byArchive ? '40%' : '2ch'} />
      </div>)}
    </div>
    <section>
      <div className="life-log-tools"><h3><SkeletonText width="9ch" /></h3><Control width="14rem" /></div>
      {Array.from({ length: 7 }, (_, i) => <article key={i} className="life-record">
        <SkeletonText width="12ch" />
        <p><SkeletonText width="72%" /></p>
        {byArchive && <div className="life-log-tools"><SkeletonText width="12ch" /></div>}
      </article>)}
    </section>
  </div>;
}

export function TrendsShape({ count = 7 }) {
  return <section className="life-trend" aria-hidden="true">
    <div className="life-log-tools"><Control width="18ch" /><SkeletonText width="20ch" /></div>
    <figure>
      <div className="life-trend-scale"><SkeletonText width="4ch" /><SkeletonText width="4ch" /><SkeletonText width="4ch" /></div>
      <Skeleton height={TREND_HEIGHT} />
      <figcaption><SkeletonText width="52%" /></figcaption>
    </figure>
    <h3>Recorded values</h3>
    {Array.from({ length: count }, (_, i) => <div key={i} className="life-log-source">
      <SkeletonText width="12ch" /><SkeletonText width="5ch" />
    </div>)}
  </section>;
}

export const exploreShapes = {
  activity: () => <RecordsShape />,
  archive: () => <RecordsShape byArchive />,
  trends: TrendsShape,
};

const titles = { photos: 'Photos', journal: 'Journal', map: 'Map', activity: 'Activity', archive: 'Archive', trends: 'Trends' };

// Shell fallback while a route loads. No imports from the lazy modules.
export function LogShape({ page = 'timeline', scope = 'week', standalone = false, map = true }) {
  if (page === 'journal') return <section className="life-log life-journal" aria-hidden="true">
    <h2>Journal</h2>
    <div className="life-journal-compose-shape">
      <SkeletonText width="26ch" /><Skeleton height="8em" /><Control width="9ch" />
    </div>
    <div className="life-journal-history">
      <div className="life-log-tools"><h3>Previous entries</h3><Control width="14rem" /></div>
      <JournalHistoryShape />
    </div>
  </section>;

  const Body = exploreShapes[page] ?? (page === 'photos' ? PhotoGridShape : page === 'map' ? MapShape : null);
  if (Body) return <section className="life-log" aria-hidden="true">
    <div className="life-log-tools">
      <h2>{titles[page]}</h2>
      {page !== 'map' && <Control width="12ch" />}
      {page === 'photos' && <Control width="14rem" />}
      <Control width="16ch" />
    </div>
    <Body />
  </section>;

  const Day = map ? DayWithMapShape : DayShape;
  const Timeline = scope === 'day' ? Day : scope === 'category' ? CategoryShape : periodShapes[scope] ?? WeekShape;
  return <section className="life-log" aria-hidden="true">
    {!standalone && scope !== 'category' && <div className="life-rule">
      <div className="life-log-tools life-log-period">
        <Skeleton className="life-log-scopes" /><Control width="19ch" />
        <Skeleton height="var(--ds-control-compact-height)" width="10.5ch" />
      </div>
    </div>}
    <div className="life-log-page-shape">
      <h2><SkeletonText width={scope === 'day' ? '12ch' : '64%'} /></h2>
      {scope === 'day' && <div className="life-log-tools">
        <Control width="16ch" /><Control width="8ch" /><Control width="13ch" />
      </div>}
      <Timeline />
    </div>
  </section>;
}
