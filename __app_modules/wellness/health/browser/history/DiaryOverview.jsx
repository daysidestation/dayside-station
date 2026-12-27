import { lazy, Suspense, useId, useMemo } from 'react';
import { IconTrendingDown, IconTrendingUp, IconArrowRight } from '@tabler/icons-react';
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

function Trend({ metric, onInspect, title, value, detail, note, busy, header, children }) {
  const id = useId();
  return (
    <UnstyledButton className="health-diary-overview__trend" data-metric={metric} aria-label={`Inspect ${metric === 'balance' ? 'deficit' : metric}`}
      aria-describedby={id} aria-busy={busy} disabled={!onInspect} onClick={event => onInspect(metric, event.currentTarget)}>
      <span id={id}>
        {header ?? <span className="health-trend-heading"><span>{title}</span><strong>{value}</strong></span>}
        <span className="health-trend-plot"><Suspense fallback={null}>{children}</Suspense></span>
        {!header && <span className="health-trend-note"><span>{detail}</span><span>{note}</span></span>}
      </span>
    </UnstyledButton>
  );
}

export function WeightTrend({ date, selected = date, weights, onInspect, wide = false, compact = !wide, projectionDays = 30, history = 'all' }) {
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
    if (current?.avg == null || prior == null) return <strong>—</strong>;
    const delta = Number((current.avg - prior).toFixed(1));
    const Icon = delta > 0 ? IconTrendingUp : delta < 0 ? IconTrendingDown : IconArrowRight;
    return <strong data-direction={delta > 0 ? 'up' : delta < 0 ? 'down' : 'steady'}>
      <Icon size={16} aria-hidden="true" />{signed(delta, 1)} {unit}
    </strong>;
  };
  // WeightProcessor stores the one-day change of the adjusted line in kcal, surplus positive.
  const balance = current?.calorieBalance;
  const estimate = balance > 0 ? 'surplus' : balance < 0 ? 'deficit' : 'balance';
  const reading = weights.error ? 'Unavailable' : weights.loading ? '…' : 'No weigh-ins';
  const weightRows = useMemo(() => {
    return Array.from({ length: 90 }, (_, i) => {
      const day = addDays(weightFrom, i);
      return byDate.get(day) ?? { date: day, avg: null, measurement: null };
    });
  }, [byDate, weightFrom]);
  const projection = useMemo(() => wide && projectionDays ? projectWeight(weightRows) : null, [weightRows, wide, projectionDays]);
  return (
    <Trend metric="weight" onInspect={onInspect} busy={weights.loading}
      header={<span className="health-weight-stats">
        <span className="health-weight-primary">
          <span>{archive.length ? 'Weight · ' + data.first.slice(0, 4) + '–' + date.slice(0, 4) : 'Weight · 90 days'}</span>
          <strong>{current?.avg == null ? '—' : current.avg.toFixed(1) + ' ' + unit}<small>trend</small></strong>
        </span>
        <span className="health-weight-latest" title={latest && weights.error ? "Refresh failed. Showing saved weight." : undefined}>
          <span>{latest ? <><span className="health-weight-prefix">{weights.error ? 'Saved' : 'Weigh-in'} · </span>
            <time dateTime={latest.date}>{shortDate(latest.date)}</time></> : 'Weigh-in'}</span>
          <strong>{latest ? latest.measurement.toFixed(1) + ' ' + unit : reading}</strong>
        </span>
        <span>7d trend{change(7)}</span>
        <span>30d trend{change(30)}</span>
        <span title="Estimated from the change in smoothed weight since yesterday">
          <span><span className="health-weight-prefix">Est. </span>{estimate}</span><strong>{balance == null ? '—' : signed(-balance) + ' kcal/day'}</strong>
        </span>
        {!compact && wide && !!projectionDays && <span title="If the past 30 days of smoothed weight change continue">
          <span>Projected{projection && <span className="health-weight-prefix"> {shortDate(projection.date)}</span>}</span>
          <strong>{projection ? projection.value.toFixed(1) + ' ' + unit : '—'}</strong>
        </span>}
      </span>}>
      <DiaryChart selected={selected} zoomRecent={wide} rows={weightRows} unit={unit} archive={archive} projection={projection} />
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
      note={count ? `${count}/${span} usable days${recent.error ? ' · Saved' : ''}` :
        recent.error ? 'Deficit unavailable' : recent.loading ? 'Loading deficit…' : `0/${span} usable days`}>
      {!!count && <DiaryChart rows={deficits} />}
    </Trend>
  );
}

export function DiaryOverview({ date, today, active, recent, weights, onInspect, workouts, ...navigation }) {
  const weight = compact => <WeightTrend date={today} selected={date} weights={weights} onInspect={onInspect}
    compact={compact} wide={!!workouts && !compact} />;
  return (
    <div className="health-diary-overview">
      <WeekStrip recent={recent} date={date} today={today} enabled={active} {...navigation} />
      {workouts ? <TrendRail weight={weight} workouts={workouts} date={today} selected={date} active={active} /> : weight(false)}
      <DeficitTrend date={date} today={today} recent={recent} onInspect={onInspect} />
    </div>
  );
}
