import { useDismissLayer } from '@/lib/ui';
import { useState } from 'react';
import { Popover, UnstyledButton } from '@mantine/core';
import { DatePicker } from '@mantine/dates';
import '@mantine/dates/styles.css';
import { IconCalendar } from '@tabler/icons-react';
import { localDateKey } from '../../../../../frontend/src/lib/calendarDay.js';
import { balanceStatus, dailyBalance } from '../dailyBalance.js';
import { useBudgetRange } from './useBudgetRange.js';

const local = date => new Date(date + 'T12:00:00');

function Month({ date, today, select, recent, initialMonth }) {
  const [month, setMonth] = useState(() => local(initialMonth));
  const from = localDateKey(new Date(month.getFullYear(), month.getMonth(), 1));
  const end = localDateKey(new Date(month.getFullYear(), month.getMonth() + 1, 0));
  const to = end < today ? end : today;
  const covered = recent?.from <= from && recent?.to >= to && !recent.error;
  const range = useBudgetRange(from, to, { enabled: !covered });
  const { byDate, loading, error } = covered ? recent : range;

  function result(d) {
    const iso = localDateKey(d);
    const day = byDate.get(iso) ?? recent?.byDate?.get(iso) ?? { date: iso };
    const balance = dailyBalance(day, today);
    const { signed, state, tone } = balance;
    const label = balanceStatus(day, balance) || (signed > 0 ? 'Surplus' : signed < 0 ? 'Deficit' : 'Break even');
    const text = signed == null ? ({ incomplete: day.loggingStatus === 'unlogged' ? '—' : 'Part', open: 'Open',
      future: '', gap: loading ? '…' : '—' })[state] : signed === 0 ? '0' : (signed < 0 ? '+' : '−') + Math.abs(signed);
    const name = d.toLocaleDateString(undefined, { dateStyle: 'full' }) + ', ' + label + (signed == null ? '' : ', ' + text + ' kcal');
    return { name, text, tone };
  }

  return <>
    <DatePicker value={local(date)} date={month} onDateChange={setMonth} maxDate={local(today)}
      ariaLabels={{ previousMonth: 'Previous month', nextMonth: 'Next month', previousYear: 'Previous year',
        nextYear: 'Next year', previousDecade: 'Previous decade', nextDecade: 'Next decade' }}
      hideOutsideDates weekendDays={[]} onChange={day => day && select(localDateKey(day))}
      getDayProps={day => {
        const { name, tone } = result(day);
        return { 'aria-label': name, title: name, 'data-tone': tone, 'aria-current': localDateKey(day) === today ? 'date' : undefined };
      }}
      renderDay={day => <span>{day.getDate()}<small>{result(day).text}</small></span>} />
    <div className="health-calendar__legend">
      <span data-tone="green">In goal</span><span data-tone="yellow">Over goal</span>
      <span data-tone="red">Surplus</span><span data-tone="blue">Low / partial</span>
    </div>
    <div className="health-calendar__footer">
      <span role="status">{error ? 'History unavailable' : loading ? 'Loading month…' : 'kcal · + deficit / − surplus'}</span>
      <UnstyledButton onClick={() => select(today)}>Today</UnstyledButton>
    </div>
  </>;
}

export function DiaryCalendar({ date, today, onSelect, recent, label, initialMonth = date }) {
  const [opened, setOpened] = useState(false);
  useDismissLayer(opened, () => setOpened(false), { managed: true });
  return <Popover width={400} opened={opened} onChange={setOpened} position="bottom" withinPortal={false}
    trapFocus returnFocus transitionProps={{ duration: 0 }}>
    <Popover.Target>
      <UnstyledButton className="health-calendar-trigger" aria-label="Jump to date" onClick={() => setOpened(!opened)}>
        {label ?? local(date).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })}
        <IconCalendar size={17} aria-hidden="true" />
      </UnstyledButton>
    </Popover.Target>
    <Popover.Dropdown className="health-calendar" aria-label="Choose diary date">
      {opened && <Month initialMonth={initialMonth} date={date} today={today} recent={recent} select={iso => { setOpened(false); onSelect(iso); }} />}
    </Popover.Dropdown>
  </Popover>;
}
