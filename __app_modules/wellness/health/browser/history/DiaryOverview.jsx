import { lazy, Suspense, useId, useMemo } from 'react';
import { UnstyledButton } from '@mantine/core';
import { fromPounds, massLabel } from '../../portable/contracts/health/mass.mjs';
import { dailyBalance } from '../dailyBalance.js';
import { useHealthDisplayPreferences } from '../display/HealthDisplayPreferences.jsx';
import { WeekStrip, addDays } from '../today/WeekStrip.jsx';
import { normalizeWeightEntries } from '../today/weightSeries.js';
import { projectWeight } from './weightHistory.js';
import { TrendRail } from './TrendRail.jsx';
import { summarizePeriod } from './periods.js';

const shortDate = iso => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const signed = (value, digits = 0) => {
  const magnitude = Math.abs(value).toFixed(digits);
  return Number(magnitude) === 0 ? magnitude : (value < 0 ? '−' : '+') + magnitude;
};

const EMPTY_ARCHIVE = [];
const DiaryChart = lazy(() => import('./DiaryCharts.jsx'));

function Trend({ metric, onInspect, title, value, detail, note, busy, footer, children }) {
  const id = useId();
  return (
    <UnstyledButton className="health-diary-overview__trend" data-metric={metric} aria-label={`Inspect ${metric === 'balance' ? 'deficit' : metric}`}
      aria-describedby={id} aria-busy={busy} disabled={!onInspect} onClick={event => onInspect(metric, event.currentTarget)}>
      <span id={id}>
        <span className="health-trend-heading"><span>{title}</span><strong>{value}</strong></span>
        <span className="health-trend-plot"><Suspense fallback={null}>{children}</Suspense></span>
        {footer ?? <span className="health-trend-note"><span>{detail}</span><span>{note}</span></span>}
      </span>
    </UnstyledButton>
  );
}

export function WeightTrend({ date, weights, onInspect, wide = false, compact = !wide, projectionDays = 30, history = 'all' }) {
  const { massUnit } = useHealthDisplayPreferences();
  const unit = massLabel(massUnit);
  const weightFrom = addDays(date, -89);
  const data = weights.data?.through && weights.data.through !== date ? null : weights.data;
  const archive = history === 'all' && !compact ? data?.archive ?? EMPTY_ARCHIVE : EMPTY_ARCHIVE;
  const readings = useMemo(() => normalizeWeightEntries(data?.recent ?? data, { unit: massUnit }), [data, massUnit]);
  const entries = useMemo(() => readings.filter(row => row.date >= weightFrom && row.date <= date),
    [readings, weightFrom, date]);
  const byDate = useMemo(() => new Map(entries.map(row => [row.date, row])), [entries]);
  const latest = entries.findLast(row => row.measurement != null) ?? (data?.latest && {
    date: data.latest.date, measurement: fromPounds(data.latest.measurement, massUnit),
  });
  const current = byDate.get(date);
  const change = days => {
    const prior = byDate.get(addDays(date, -days))?.avg;
    return current?.avg == null || prior == null ? '—' : signed(current.avg - prior, 1) + ' ' + unit;
  };
  // WeightProcessor stores the one-day change of the adjusted line in kcal, surplus positive.
  const balance = current?.calorieBalance;
  const estimate = balance > 0 ? 'Est. surplus' : balance < 0 ? 'Est. deficit' : 'Est. balance';
  const reading = weights.error ? 'Weight unavailable' : latest ? <time dateTime={latest.date}>{shortDate(latest.date)}</time> :
    weights.loading ? 'Loading weight…' : 'No weigh-ins';
  const weightRows = useMemo(() => {
    return Array.from({ length: 90 }, (_, i) => {
      const day = addDays(weightFrom, i);
      return byDate.get(day) ?? { date: day, avg: null, measurement: null };
    });
  }, [byDate, weightFrom]);
  const projection = useMemo(() => wide && projectionDays ? projectWeight(weightRows) : null, [weightRows, wide, projectionDays]);
  return (
    <Trend metric="weight" title={archive.length ? 'Weight · ' + data.first.slice(0, 4) + '–' + date.slice(0, 4) : 'Weight · 90 days'} onInspect={onInspect} busy={weights.loading}
      value={<>{latest && <small>{reading}</small>}{latest ? latest.measurement.toFixed(1) + ' ' + unit : reading}</>}
      footer={<span className="health-weight-stats">
        <span>7d trend<strong>{change(7)}</strong></span>
        <span>30d trend<strong>{change(30)}</strong></span>
        <span title="Estimated from the change in smoothed weight since yesterday">
          {estimate}<strong>{balance == null ? '—' : signed(-balance) + ' kcal/day'}</strong>
        </span>
        {!compact && projection && <span title="If the past 30 days of smoothed weight change continue">
          Projected {shortDate(projection.date)}<strong>{projection.value.toFixed(1)} {unit}</strong>
        </span>}
      </span>}>
      <DiaryChart zoomRecent={wide} rows={weightRows} unit={unit} archive={archive} projection={projection} />
    </Trend>
  );
}

export function DeficitTrend({ date, today, recent, onInspect, days = 30 }) {
  const from = addDays(date, 1 - days);
  const { count, mean, span } = summarizePeriod({ from, to: date }, recent.days, [], today);
  const deficits = useMemo(() => Array.from({ length: span }, (_, i) => {
    const day = addDays(from, i);
    const { tone, signed } = dailyBalance(recent.byDate.get(day) ?? { date: day }, today);
    return { date: day, tone, deficit: signed == null ? null : -signed };
  }), [from, span, recent.byDate, today]);

  return (
    <Trend metric="balance" title={`Deficit · ${days}d avg`} onInspect={onInspect} busy={recent.loading}
      value={`${mean == null ? '—' : signed(-mean)} kcal/day`}
      detail={`${shortDate(from)} – ${shortDate(date)}`}
      note={recent.error ? 'Deficit unavailable' : recent.loading ? 'Loading deficit…' : `${count}/${span} usable days`}>
      {!!count && <DiaryChart rows={deficits} />}
    </Trend>
  );
}

export function DiaryOverview({ date, today, active, recent, weights, onInspect, workouts, ...navigation }) {
  const weight = compact => <WeightTrend date={date} weights={weights} onInspect={onInspect}
    compact={compact} wide={!!workouts && !compact} />;
  return (
    <div className="health-diary-overview">
      <WeekStrip recent={recent} date={date} today={today} enabled={active} {...navigation} />
      {workouts ? <TrendRail weight={weight} workouts={workouts} date={date} active={active} /> : weight(false)}
      <DeficitTrend date={date} today={today} recent={recent} onInspect={onInspect} />
    </div>
  );
}
