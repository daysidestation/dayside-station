import { useId, useMemo } from 'react';
import { UnstyledButton } from '@mantine/core';
import { massLabel } from '../../portable/contracts/health/mass.mjs';
import { dailyBalance } from '../dailyBalance.js';
import { useHealthDisplayPreferences } from '../display/HealthDisplayPreferences.jsx';
import { WeekStrip, addDays } from '../today/WeekStrip.jsx';
import { normalizeWeightEntries } from '../today/weightSeries.js';
import { summarizePeriod } from './periods.js';
import { useHistory } from './useHistory.js';

const shortDate = iso => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const signed = (value, digits = 0) => {
  const magnitude = Math.abs(value).toFixed(digits);
  return Number(magnitude) === 0 ? magnitude : (value < 0 ? '−' : '+') + magnitude;
};

// Both plots reserve the same horizontal slot for each calendar date.
const x = i => i * 6 + 3;

function WeightPlot({ rows }) {
  const values = rows.flatMap(row => [row?.measurement, row?.avg]).filter(Number.isFinite);
  if (!values.length) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const y = value => 20 - (value - (min + max) / 2) * 34 / Math.max(max - min, 0.5);
  const trend = rows.map((row, i) => {
    if (row?.avg == null) return '';
    return `${rows[i - 1]?.avg == null ? 'M' : 'L'}${x(i)} ${y(row.avg)}`;
  }).join(' ');
  return (
    <svg viewBox="0 0 180 40" preserveAspectRatio="none" aria-hidden="true">
      <path d={trend} fill="none" stroke="var(--ds-accent)" strokeWidth="2" />
      {rows.map((row, i) => row?.measurement != null &&
        <circle key={row.date} cx={x(i)} cy={y(row.measurement)} r="2" fill="currentColor" />)}
    </svg>
  );
}

function BalancePlot({ rows }) {
  const scale = 18 / Math.max(1, ...rows.map(row => Math.abs(row.signed)));
  return (
    <svg viewBox="0 0 180 40" preserveAspectRatio="none" aria-hidden="true">
      <path d="M0 20H180" stroke="var(--ds-border)" />
      {rows.map(({ date, tone, signed: value }, i) => {
        if (value == null) return null;
        const height = Math.max(2, Math.abs(value) * scale);
        return <rect key={date} x={x(i) - 2} width="4" height={height}
          y={value > 0 ? 20 - height : value === 0 ? 19 : 20}
          fill="currentColor" className={`health-weekstrip__kcal--${tone}`} />;
      })}
    </svg>
  );
}

function Trend({ metric, onInspect, children }) {
  const id = useId();
  return (
    <UnstyledButton className="health-diary-overview__trend" aria-label={`Inspect ${metric}`}
      aria-describedby={id} disabled={!onInspect} onClick={() => onInspect(metric)}>
      <span id={id}>{children}</span>
    </UnstyledButton>
  );
}

export function DiaryOverview({ date, today, active, onInspect, ...navigation }) {
  const { recent, weights } = useHistory({ active, expanded: false, today, asOf: date });
  const { massUnit } = useHealthDisplayPreferences();
  const unit = massLabel(massUnit);
  const from = addDays(date, -29);
  const entries = useMemo(() => normalizeWeightEntries(weights.data, { unit: massUnit })
    .filter(row => row.date >= from && row.date <= date), [weights.data, massUnit, from, date]);
  const byDate = new Map(entries.map(row => [row.date, row]));
  const latest = entries.findLast(row => row.measurement != null);
  const current = byDate.get(date)?.avg;
  const prior = byDate.get(addDays(date, -7))?.avg;
  const delta = current != null && prior != null ? signed(current - prior, 1) + ' ' + unit : '—';
  const { count, mean, span } = summarizePeriod({ from, to: date }, recent.days, entries, today);
  const dates = Array.from({ length: span }, (_, i) => addDays(from, i));

  return (
    <div className="health-diary-overview">
      <WeekStrip date={date} today={today} enabled={active} {...navigation} />
      <Trend metric="weight" onInspect={onInspect}>
        <span>Weight · 30 days</span>
        {weights.error ? <strong>Weight unavailable</strong> : weights.loading ? 'Loading weight…' : <>
          <strong>{latest ? `${latest.measurement.toFixed(1)} ${unit}` : 'No weigh-ins'}</strong>
          {latest && <time dateTime={latest.date}>{shortDate(latest.date)}</time>}
          <WeightPlot rows={dates.map(d => byDate.get(d))} />
          <span>7d trend {delta}</span>
        </>}
      </Trend>
      <Trend metric="balance" onInspect={onInspect}>
        <span>Balance · 30d avg</span>
        {recent.error ? <strong>Balance unavailable</strong> : recent.loading ? 'Loading balance…' : <>
          <strong>{mean == null ? '—' : signed(mean)} kcal/day</strong>
          <span>{shortDate(from)} – {shortDate(date)}</span>
          <BalancePlot rows={dates.map(d => dailyBalance(recent.byDate.get(d) ?? { date: d }, today))} />
          <span>{count}/{span} usable days</span>
        </>}
      </Trend>
    </div>
  );
}
