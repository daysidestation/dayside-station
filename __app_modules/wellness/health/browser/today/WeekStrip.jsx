import { useEffect, useState } from 'react';
import { UnstyledButton } from '@mantine/core';
import { addCalendarDays as addDays } from "../../../../../frontend/src/lib/calendarDay.js";
import { DiaryCalendar } from './DiaryCalendar.jsx';
import { useBudgetRange } from "./useBudgetRange.js";
import { dailyBalance, balanceStatus } from '../dailyBalance.js';
import { summarizePeriod } from '../history/periods.js';
import { isISODate } from '../../portable/contracts/health/isoDate.mjs';

export { addDays };

const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const compactStatus = {
  'In progress': 'Today', 'Confirmed below floor': 'Low', Incomplete: 'Partial',
  Unavailable: 'N/A', 'No weight': 'No wt', Loading: '…', Future: '',
};

function dayOutcome(value) {
  if (value == null) return '—';
  if (value === 0) return '0';
  return (value < 0 ? '↓' : '↑') + Math.abs(value);
}

const earlier = (a, b) => (a < b ? a : b);
const monthKey = (iso) => iso.slice(0, 7);
const rangeLabel = (from, to) => {
  const a = new Date(`${from}T12:00:00`);
  const b = new Date(`${to}T12:00:00`);
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).formatRange(a, b);
};
export const weekEnd = (iso) => {
  const day = new Date(`${iso}T12:00:00`).getDay();
  return addDays(iso, (7 - day) % 7);
};

function outcome(value, grouped = false) {
  if (value == null) return null;
  if (value === 0) return '0 kcal, break even';
  return `${grouped ? Math.abs(value).toLocaleString('en-US') : Math.abs(value)} kcal ${value < 0 ? 'deficit' : 'surplus'}`;
}

export function WeekStrip({ date, today, recent, onDateChange, viewportEnd, onViewportChange, enabled = true, details = ['protein', 'exerciseMinutes'] }) {
  // Selection and viewport are separate state. The old strip used `date` as
  // its right edge, so selecting Tuesday made the entire week jump left and
  // looked like an accidental scroll. A click inside this window now changes
  // only the selection; the arrow controls are the only things that move it.
  const [localEnd, setEnd] = useState(() => weekEnd(earlier(date, today)));
  const end = viewportEnd || localEnd;
  const from = addDays(end, -6);
  const covered = recent && recent.from <= from && recent.to >= earlier(end, today);
  const separate = useBudgetRange(from, end, { enabled: enabled && !covered });
  const { days, byDate, loading, error, reload } = covered ? recent : separate;
  const dates = Array.from({ length: 7 }, (_, i) => addDays(end, -6 + i));
  const hasWeek = dates.some(d => byDate.has(d));
  const balances = dates.map(d => dailyBalance(byDate.get(d) ?? { date: d }, today));
  const { count, mean, total } = summarizePeriod({ from, to: end }, days, [], today);
  const stats = {
    protein: { title: 'Protein', unit: 'g', value: day => day?.food > 0 ? day.macros?.protein : null },
    exerciseMinutes: { title: 'Exercise', unit: 'min', value: day => day?.exerciseMinutes },
  };
  const select = iso => {
    if (!isISODate(iso) || iso > today) return;
    if (!viewportEnd) setEnd(weekEnd(iso));
    onDateChange(iso);
  };

  useEffect(() => {
    const capped = earlier(date, today);
    setEnd(weekEnd(capped));
  }, [date, today]);

  const moveWeek = (days) => {
    if (onViewportChange) onViewportChange(addDays(end, days));
    else setEnd(current => addDays(current, days));
  };

  return (
    <div className="health-weekstrip" role="group" aria-label="Week navigator" aria-busy={loading}>
      <div className="health-weekstrip__nav">
        <div className="health-weekstrip__paging">
          <UnstyledButton className="health-weekstrip__week-btn" aria-label="Previous week"
            onClick={() => moveWeek(-7)}>‹</UnstyledButton>
          <DiaryCalendar date={date} today={today} recent={recent} onSelect={select}
            initialMonth={date < from ? from : earlier(date, end)} label={rangeLabel(from, end)} />
          <UnstyledButton className="health-weekstrip__week-btn" aria-label="Next week"
            disabled={end >= today} onClick={() => moveWeek(7)}>›</UnstyledButton>
        </div>
        <UnstyledButton className="health-weekstrip__jump" disabled={date === today && end === weekEnd(today)}
          onClick={() => select(today)}>Today</UnstyledButton>
      </div>
      <div className="health-weekstrip__days">
        {dates.map((d, i) => {
          const dt = new Date(`${d}T12:00:00`);
          const day = byDate.get(d) || null;
          const { state, signed, tone } = balances[i];
          const status = state === 'gap' && loading ? 'Loading' : balanceStatus(day, balances[i]);
          const caption = state === 'final'
            ? signed > 0 ? 'Surplus' : signed < 0 ? 'Deficit' : 'Even'
            : compactStatus[status] ?? status;
          const isActive = d === date;
          const isToday = d === today;
          const dayName = dt.toLocaleDateString(undefined, { dateStyle: 'full' });
          const label = [dayName, status, outcome(signed)].filter(Boolean).join(', ');
          const startsMonth = i === 0 || monthKey(d) !== monthKey(dates[i - 1]);
          const crossesMonth = i > 0 && startsMonth;

          return (
            <UnstyledButton key={d}
              data-date={d}
              className={[
                'health-weekstrip__cell',
                isActive ? 'health-weekstrip__cell--active' : '',
                isToday ? 'health-weekstrip__cell--today' : '',
                crossesMonth ? 'health-weekstrip__cell--month-start' : '',
              ].filter(Boolean).join(' ')}
              aria-current={isToday ? 'date' : undefined}
              aria-pressed={isActive}
              disabled={d > today}
              aria-label={label} title={label}
              onFocus={({ currentTarget }) => {
                if (currentTarget.matches(':focus-visible')) {
                  currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' });
                }
              }}
              onClick={() => select(d)}>
              <span className="health-weekstrip__dow">{WEEKDAY_SHORT[dt.getDay()]} <span className="health-weekstrip__num">{dt.getDate()}</span></span>
              <span className={`health-weekstrip__kcal health-weekstrip__kcal--${status === 'Unlogged' ? 'neutral' : tone}`}>
                {d > today ? null : dayOutcome(signed)}
              </span>
              <span className="health-weekstrip__short" data-partial={status === 'Incomplete' || undefined} aria-hidden="true">
                {caption}
              </span>
            </UnstyledButton>
          );
        })}
      </div>
      {details.length > 0 && <div className="health-weekstrip__stats">
        {details.map(key => stats[key]).map(({ title, unit, value }) => {
          const values = dates.map(d => d > today ? null : value(byDate.get(d)));
          const known = values.filter(Number.isFinite);
          const peak = Math.max(1, ...known);
          const total = known.reduce((a, b) => a + b, 0);
          return <div key={title} data-unit={unit}>
            <div><span>{title} · {unit}</span>
              <span>{known.length ? title === 'Protein' ? Math.round(total / known.length) + ' g avg' : Math.round(total) + ' min total' : '—'}</span>
            </div>
            <div>{values.map((v, i) => <span key={dates[i]} title={dates[i] + ' · ' + title} data-selected={dates[i] === date}
              style={{ '--share': Number.isFinite(v) ? (v / peak * 80) + '%' : '0%' }}>
              {Number.isFinite(v) ? <>{Math.round(v)}<small>{unit === 'g' ? 'g P' : 'm'}</small></> : '—'}
            </span>)}</div>
          </div>;
        })}
      </div>}
      <div className="health-weekstrip__summary">
        <div role="status">
          {hasWeek || (!error && !loading) ? <>
            <strong>{outcome(total, true) ?? 'Net —'}</strong>
            <span>{`Avg ${mean == null ? '—' : Math.abs(mean).toLocaleString('en-US') + ' kcal'} · ${count} usable ${count === 1 ? 'day' : 'days'}`}</span>
          </> : error ? 'Could not load week' : 'Loading week…'}
        </div>
        {error ? <UnstyledButton onClick={() => reload()}>{hasWeek ? 'Cached · Retry' : 'Retry'}</UnstyledButton>
          : <span className="health-weekstrip__key"><span>↓ In goal</span> · <span>↓ Over goal</span></span>}
      </div>
    </div>
  );
}
export default WeekStrip;
