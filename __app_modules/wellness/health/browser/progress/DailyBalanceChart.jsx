import { useState } from 'react';
import { addCalendarDays } from '../../../../../frontend/src/lib/calendarDay.js';
import { UnstyledButton } from '@mantine/core';
import { dailyBalance, balanceStatus } from '../dailyBalance.js';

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
  return (
    <section className="health-balance health-balance__days" aria-label="Daily breakdown">
      <strong>Daily breakdown · {from}{to !== from && ' – ' + to} · kcal</strong>
      {addCalendarDays(from, 7) <= to && <div className="history-actions">
        <UnstyledButton disabled={start === from} onClick={() => move(-7)}>Earlier days</UnstyledButton>
        <UnstyledButton disabled={dates.at(-1) === to} onClick={() => move(7)}>Later days</UnstyledButton>
      </div>}
      {dates.map(date => {
        const day = byDate.get(date) ?? { date };
        const row = dailyBalance(day, today);
        const status = balanceStatus(day, row);
        const details = [
          'Food ' + (day.food ?? '—'),
          'Exercise ' + (day.exercise ?? '—'),
          measured.get(date) != null && measured.get(date).toFixed(1) + ' ' + unit,
        ].filter(Boolean).join(' · ');
        return (
          <UnstyledButton type="button" key={date} data-tone={row.tone} onClick={() => onSelect(date)}
            aria-label={[date, outcome(row.signed), status, details].filter(Boolean).join(', ')}>
            <time dateTime={date}>{date}</time>
            <b>{row.signed == null ? '—' : signedKcal(row.signed)}</b>
            {status && <span>{status}</span>}
            <span>{details}</span>
          </UnstyledButton>
        );
      })}
    </section>
  );
}
