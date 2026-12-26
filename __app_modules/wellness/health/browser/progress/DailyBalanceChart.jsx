import { UnstyledButton } from '@mantine/core';
import { dailyBalance, balanceSummary } from '../dailyBalance.js';

const signedKcal = value => value < 0 ? `−${-value}` : value > 0 ? `+${value}` : '0';
const standing = { green: 'Within goal', yellow: 'Over goal' };
const labels = { open: 'Open', future: 'Future', incomplete: 'Incomplete', gap: 'Unavailable',
  confirmed: 'Confirmed', fasting: 'Fasted' };

function status(day, state) {
  if (state === 'gap' && day.error === 'NO_WEIGHT_DATA') return 'No weight';
  if (state === 'incomplete' && day.loggingStatus === 'unlogged') return 'Unlogged';
  return labels[state];
}

function outcome(value) {
  if (value == null) return null;
  if (value === 0) return '0 kcal balanced';
  return `${Math.abs(value)} kcal ${value < 0 ? 'deficit' : 'surplus'}`;
}

export function DailyBalanceChart({ days = [], today, onSelect }) {
  const rows = days.map(day => dailyBalance(day, today));
  const { count, mean } = balanceSummary(rows);
  const domain = Math.max(1, ...rows.map(({ signed }) => Math.abs(signed ?? 0)));

  return (
    <div className="health-balance">
      <div className="health-balance__summary">
        <strong>{mean == null ? 'No completed balances' : `${signedKcal(mean)} kcal/day`}</strong>
        <span>Average over {count} of {rows.length} days · Estimated with current goals</span>
      </div>
      <div className="health-balance__scale" aria-hidden="true">
        <span>+{domain} surplus</span><span>0</span><span>−{domain} deficit</span>
        <div className="health-balance__plot">
          {rows.map(({ date, signed, tone }) => (
            <span key={date} className="health-balance__bar" data-tone={tone}
              data-kind={signed == null ? 'gap' : signed === 0 ? 'zero' : signed > 0 ? 'surplus' : 'deficit'}
              style={signed ? { height: `${50 * Math.abs(signed) / domain}%`, [signed > 0 ? 'bottom' : 'top']: '50%' } : undefined} />
          ))}
        </div>
      </div>
      {rows.length > 0 && <div className="health-balance__dates">
        <span>{rows[0].date} – {rows.at(-1).date}</span>
        <span>Select a day to open its log</span>
      </div>}
      <div className="health-balance__days">
        {rows.map(({ date, signed, state, tone }, index) => {
          const label = status(days[index], state);
          return (
            <UnstyledButton type="button" key={date} data-tone={tone} onClick={() => onSelect(date)}
              aria-label={[date, outcome(signed), label, standing[tone]].filter(Boolean).join(', ')}>
              <time dateTime={date}>{Number(date.slice(5, 7))}/{Number(date.slice(8))}</time>
              {signed != null && <b>{signedKcal(signed)}</b>}
              {label && <small>{label}</small>}
            </UnstyledButton>
          );
        })}
      </div>
    </div>
  );
}
