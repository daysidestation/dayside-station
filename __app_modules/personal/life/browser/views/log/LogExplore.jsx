import { Button, Select } from '@/lib/ui';
import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { localDateKey, addCalendarDays } from '@/lib/calendarDay.js';
import { useLifeUsername } from '../../hooks/useLifeUser.js';
import { useLifeFeatures } from '../../hooks/useLifeFeatures.js';
import { useLifelog } from '../../hooks/useLifelog.js';
import { formatDate, formatDateRange, humanize } from '../../lib/format.js';
import { DayLocation } from './DayLocation.jsx';
import { exploreShapes } from './LogShapes.jsx';
import { TREND_HEIGHT } from './shared/logLayout.js';
import { LogReadRegion } from './shared/LogReadRegion.jsx';
import { periodEnding, metrics, sourceCatalog } from './shared/logModels.js';
import './Log.scss';

export function LogMap() {
  const owner = useLifeUsername();
  const { state } = useLocation();
  const { enabled } = useLifeFeatures();
  const [date, setDate] = useState(() => formatDate(state?.date) ? state.date : localDateKey());
  return (
    <section className="life-log">
      <div className="life-log-tools">
        <h2>Map</h2>
        <input className="ds-input" type="date" aria-label="Map date" value={date} onChange={e => e.target.value && setDate(e.target.value)} />
        {enabled('timeline') && <Link className="life-action" to={'/life/log/' + date}>Open day</Link>}
      </div>
      <DayLocation key={owner + date} username={owner} date={date} standalone />
    </section>
  );
}

function Period({ page, children }) {
  const [scope, setScope] = useState('month');
  const [end, setEnd] = useState(localDateKey);
  const { enabled } = useLifeFeatures();
  const read = useLifelog(periodEnding(scope, end));
  const days = read.data?.days ?? {};
  const catalog = sourceCatalog(days, enabled);
  return (
    <section className="life-log">
      <div className="life-log-tools">
        <h2>{humanize(page)}</h2>
        <Select density="compact" aria-label="Period" value={scope} onChange={e => setScope(e.target.value)}>
          <option value="week">7 days</option>
          <option value="month">30 days</option>
          <option value="season">90 days</option>
          <option value="year">365 days</option>
        </Select>
        <label>Ending <input className="ds-input" type="date" value={end} onChange={e => e.target.value && setEnd(e.target.value)} /></label>
      </div>
      <LogReadRegion read={read} placeholder={exploreShapes[page]}
        empty={!catalog.length && <p className="life-muted">No records for this period. Try a different end date.</p>}>
        {children({ catalog, days, timeline: enabled('timeline') })}
      </LogReadRegion>
    </section>
  );
}

function Records({ catalog, timeline, byArchive }) {
  const [selected, select] = useState('');
  const [filter, setFilter] = useState('');
  const current = catalog.find(group => group.source === selected) ?? catalog[0];
  const records = current.dates.filter(entry => (entry.text || '').toLowerCase().includes(filter.trim().toLowerCase()));
  return (
    <div className="life-log-records">
      <div>
        <h3>{byArchive ? 'Sources' : 'Recorded days'}</h3>
        {catalog.map(group => (
          <Button key={group.source} density="compact" variant={current === group ? 'secondary' : 'plain'}
            wrapLabel={false} className="life-log-source" aria-pressed={current === group}
            onClick={() => { select(group.source); setFilter(''); }}>
            <span>{group.label}</span>
            <span>{byArchive ? humanize(group.category) : group.dates.length}</span>
          </Button>
        ))}
      </div>
      <section>
        <div className="life-log-tools">
          <h3>{current.label}</h3>
          <input className="ds-input" type="search" value={filter} placeholder="Find in summaries" aria-label="Filter summaries" onChange={e => setFilter(e.target.value)} />
        </div>
        {!records.length && <p role="status">No matches. <Button variant="plain" density="compact" onClick={() => setFilter('')}>Clear</Button></p>}
        {records.reverse().map(({ date, text, record }) => (
          <article key={date} className="life-record">
            {timeline ? <Link className="life-action" to={'/life/log/' + date}>{formatDate(date)}</Link> : <h4>{formatDate(date)}</h4>}
            <p>{text || 'No summary available.'}</p>
            {byArchive && <details><summary>Source record</summary><pre>{JSON.stringify(record, null, 2)}</pre></details>}
          </article>
        ))}
      </section>
    </div>
  );
}

export function LogActivity() {
  return <Period page="activity">{props => <Records {...props} />}</Period>;
}

export function LogArchive() {
  return <Period page="archive">{props => <Records {...props} byArchive />}</Period>;
}

function TrendPlot({ days, catalog, timeline }) {
  const [selected, select] = useState('');
  const measures = metrics(catalog);
  const metric = measures.find(item => item.title === selected) ?? measures[0];
  const dates = Object.keys(days).sort();
  const calendarStart = dates[0];
  const calendarEnd = dates.at(-1);
  const span = Math.round((Date.parse(calendarEnd) - Date.parse(calendarStart)) / 86400000) + 1;
  const [limit, setLimit] = useState(7);

  if (!metric) return (
    <section>
      <h3>Days with records</h3>
      {catalog.map(({ source, label, dates: records }) => <div key={source} className="life-log-source">
        <span>{label}</span><span>{records.length} of {span} days</span>
      </div>)}
    </section>
  );
  const amounts = metric.values.map(v => v.value);
  const max = Math.max(1, ...amounts);
  const byDate = new Map(metric.values.map(row => [row.date, row.value]));
  const format = value => value.toLocaleString(undefined, { maximumFractionDigits: 2 });
  const mean = amounts.reduce((sum, v) => sum + v, 0) / amounts.length;
  return (
    <section className="life-trend">
      <div className="life-log-tools">
        <Select density="compact" aria-label="Measure" value={metric.title} onChange={event => { select(event.target.value); setLimit(7); }}>
          {measures.map(item => <option key={item.title}>{item.title}</option>)}
        </Select>
        <p className="life-muted">Average <strong>{format(mean)}</strong> over {amounts.length} of {span} days</p>
      </div>
      <figure>
        <div className="life-trend-scale" aria-hidden="true"><span>{format(max)}</span><span>{format(max / 2)}</span><span>0</span></div>
        <svg role="img" aria-label={metric.title + ', ' + formatDateRange(calendarStart, calendarEnd)}
          viewBox={'0 0 ' + span * 10 + ' 110'} width="100%" height={TREND_HEIGHT} preserveAspectRatio="none">
          {[5, 55, 105].map(y => <line key={y} x1="0" x2={span * 10} y1={y} y2={y}
            stroke="var(--ds-border)" vectorEffect="non-scaling-stroke" />)}
          {Array.from({ length: span }, (_, index) => {
            const date = addCalendarDays(calendarStart, index);
            const v = byDate.get(date);
            const height = v == null ? 2 : Math.max(1, v / max * 100);
            const width = span < 15 ? 1.5 : 6;
            return <rect key={date} fill={v == null ? 'var(--ds-text-mid)' : 'var(--ds-chart-line)'}
              x={index * 10 + (10 - width) / 2} y={105 - height} width={width} height={height}>
              <title>{formatDate(date)} · {v == null ? 'No record' : format(v)}</title>
            </rect>;
          })}
        </svg>
        <figcaption>{formatDateRange(calendarStart, calendarEnd)} · Short dashes mark missing days.</figcaption>
      </figure>
      <h3>Recorded values</h3>
      {metric.values.slice(-limit).reverse().map(({ date, value }) => {
        const content = <><span>{formatDate(date)}</span><strong>{format(value)}</strong></>;
        return timeline ? <Link key={date} className="life-action life-log-source" to={'/life/log/' + date}>{content}</Link>
          : <div key={date} className="life-log-source">{content}</div>;
      })}
      {limit < amounts.length && <Button variant="plain" density="compact" onClick={() => setLimit(limit + 30)}>Earlier values</Button>}
    </section>
  );
}

export function LogTrends() {
  return <Period page="trends">{props => <TrendPlot {...props} />}</Period>;
}
