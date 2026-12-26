import { useState } from 'react';
import { addCalendarDays } from '../../../../../frontend/src/lib/calendarDay.js';
import { UnstyledButton } from '@mantine/core';
import { dailyBalance, balanceStatus } from '../dailyBalance.js';

const dateLabel = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });
const weekday = new Intl.DateTimeFormat('en-US', { weekday: 'short' });
const range = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const noon = date => new Date(date + 'T12:00:00');

const signedKcal = value => value < 0 ? `−${-value}` : value > 0 ? `+${value}` : '0';

function outcome(value) {
  if (value == null) return null;
  if (value === 0) return '0 kcal balanced';
  return `${Math.abs(value)} kcal ${value < 0 ? 'deficit' : 'surplus'}`;
}

export function DailyBalanceChart({ days = [], period, today, onSelect, page, onPage, weights = [], unit }) {
  const from = period?.from ?? days[0]?.date;
  const to = period?.to ?? days.at(-1)?.date;
  const [start, setStart] = useState(page && page.from === from && page.to === to ? page.start : from);
  const move = offset => {
    const next = addCalendarDays(start, offset);
    setStart(next);
    onPage?.(next);
  };
  const byDate = new Map(days.map(day => [day.date, day]));
  const measured = new Map(weights.map(row => [row.date, row.measurement]));
  const dates = Array.from({ length: 7 }, (_, i) => addCalendarDays(start, i)).filter(date => date <= to);
  const paged = addCalendarDays(from, 7) <= to;
  return (
    <section className="health-balance health-balance__days daily-table" aria-label="Daily breakdown">
      <div className="daily-table__title">
        <strong>Daily breakdown</strong>
        <span>{range.formatRange(noon(start), noon(dates.at(-1)))}</span>
        {paged && <div className="daily-table__pages">
          <UnstyledButton disabled={start === from} onClick={() => move(-7)}>Earlier days</UnstyledButton>
          <UnstyledButton disabled={dates.at(-1) === to} onClick={() => move(7)}>Later days</UnstyledButton>
        </div>}
      </div>
      <table aria-label="Daily calorie balance and measured weight">
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col">Balance <small>kcal</small></th>
            <th scope="col">Food <small>kcal</small></th>
            <th scope="col">Exercise <small>kcal</small></th>
            <th scope="col">Weight <small>{unit}</small></th>
            <th scope="col">Status</th>
          </tr>
        </thead>
        <tbody>
          {dates.map(date => {
            const day = byDate.get(date) ?? { date };
            const row = dailyBalance(day, today);
            const status = balanceStatus(day, row);
            const weight = measured.get(date)?.toFixed(1);
            const details = [
              date, outcome(row.signed), status,
              'Food ' + (day.food ?? '—') + ' kcal',
              'Exercise ' + (day.exercise ?? '—') + ' kcal',
              weight && 'Weight ' + weight + ' ' + unit,
            ].filter(Boolean).join(', ');
            const local = noon(date);
            return (
              <tr key={date} data-tone={row.tone}>
                <th scope="row">
                  <UnstyledButton type="button" onClick={() => onSelect(date)} aria-label={details}>
                    <time dateTime={date}><span>{weekday.format(local)}</span>{dateLabel.format(local)}</time>
                  </UnstyledButton>
                </th>
                <td><b>{row.signed == null ? '—' : signedKcal(row.signed)}</b></td>
                <td>{day.food ?? '—'}</td>
                <td>{day.exercise ?? '—'}</td>
                <td>{weight ?? '—'}</td>
                <td>{status ?? (row.signed > 0 ? 'Surplus' : row.signed === 0 ? 'Balanced' : 'Deficit')}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
