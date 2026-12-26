import { lazy, Suspense, useId, useMemo } from 'react';
import { UnstyledButton } from '@mantine/core';
import { massLabel } from '../../portable/contracts/health/mass.mjs';
import { dailyBalance } from '../dailyBalance.js';
import { useHealthDisplayPreferences } from '../display/HealthDisplayPreferences.jsx';
import { WeekStrip, addDays } from '../today/WeekStrip.jsx';
import { normalizeWeightEntries } from '../today/weightSeries.js';
import { summarizePeriod } from './periods.js';

const shortDate = iso => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const signed = (value, digits = 0) => {
  const magnitude = Math.abs(value).toFixed(digits);
  return Number(magnitude) === 0 ? magnitude : (value < 0 ? '−' : '+') + magnitude;
};

const DiaryChart = lazy(() => import('./DiaryCharts.jsx'));

function Trend({ metric, onInspect, title, value, detail, note, busy, children }) {
  const id = useId();
  return (
    <UnstyledButton className="health-diary-overview__trend" aria-label={`Inspect ${metric}`}
      aria-describedby={id} aria-busy={busy} disabled={!onInspect} onClick={event => onInspect(metric, event.currentTarget)}>
      <span id={id}>
        <span className="health-trend-heading"><span>{title}</span><strong>{value}</strong></span>
        <span className="health-trend-plot"><Suspense fallback={null}>{children}</Suspense></span>
        <span className="health-trend-note"><span>{detail}</span><span>{note}</span></span>
      </span>
    </UnstyledButton>
  );
}

export function DiaryOverview({ date, today, active, recent, weights, onInspect, ...navigation }) {
  const { massUnit } = useHealthDisplayPreferences();
  const unit = massLabel(massUnit);
  const from = addDays(date, -29);
  const weightFrom = addDays(date, -83);
  const readings = useMemo(() => normalizeWeightEntries(weights.data, { unit: massUnit }), [weights.data, massUnit]);
  const entries = useMemo(() => readings.filter(row => row.date >= weightFrom && row.date <= date),
    [readings, weightFrom, date]);
  const byDate = useMemo(() => new Map(entries.map(row => [row.date, row])), [entries]);
  const latest = entries.findLast(row => row.measurement != null);
  const current = byDate.get(date)?.avg;
  const prior = byDate.get(addDays(date, -7))?.avg;
  const delta = current != null && prior != null ? signed(current - prior, 1) + ' ' + unit : '—';
  const { count, mean, span } = summarizePeriod({ from, to: date }, recent.days, entries, today);
  const weightRows = useMemo(() => {
    return Array.from({ length: 84 }, (_, i) => {
      const day = addDays(weightFrom, i);
      return byDate.get(day) ?? { date: day, avg: null, measurement: null };
    });
  }, [byDate, weightFrom]);
  const balances = useMemo(() => Array.from({ length: span }, (_, i) => {
    const day = addDays(from, i);
    return dailyBalance(recent.byDate.get(day) ?? { date: day }, today);
  }), [from, span, recent.byDate, today]);

  return (
    <div className="health-diary-overview">
      <WeekStrip recent={recent} date={date} today={today} enabled={active} {...navigation} />
      <Trend metric="weight" title="Weight · 12 weeks" onInspect={onInspect} busy={weights.loading}
        value={latest ? `${latest.measurement.toFixed(1)} ${unit}` : '—'}
        detail={weights.error ? 'Weight unavailable' : latest ? <time dateTime={latest.date}>{shortDate(latest.date)}</time> :
          weights.loading ? 'Loading weight…' : 'No weigh-ins'}
        note={`7d trend ${delta}`}>
        <DiaryChart rows={weightRows} unit={unit} />
      </Trend>
      <Trend metric="balance" title="Balance · 30d avg" onInspect={onInspect} busy={recent.loading}
        value={`${mean == null ? '—' : signed(mean)} kcal/day`}
        detail={`${shortDate(from)} – ${shortDate(date)}`}
        note={recent.error ? 'Balance unavailable' : recent.loading ? 'Loading balance…' : `${count}/${span} usable days`}>
        {!!count && <DiaryChart rows={balances} />}
      </Trend>
    </div>
  );
}
